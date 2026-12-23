/**
 * Jobs: their contracts (typed, versioned payloads), what happens after a failure, and what happens when a
 * worker dies in the middle. (Running the queue itself, two workers at once and the queue's own rights are
 * in tests/pg/worker.test.ts.)
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import os from "node:os";
import { firstRow } from "@/db/client";
import { ownerDb, resetEnv, useTempDb } from "../helpers";
import { jobs } from "@/db/schema";
import { InvalidJobPayloadError, JOB_VERSION, payloadFor, payloadOf } from "@/lib/jobs/contracts";
import { claimNextJob, enqueueJob, failJob, queueHealth, recoverStaleJobs, retryDelayMs } from "@/lib/jobs/queue";
import { drainQueue, retryAfterMsOf, runJob } from "@/lib/jobs/worker";
import { runInWorkspace } from "@/lib/workspace";

const A = "ws-harbour";
const rowOf = async (id: string) => (await ownerDb().select().from(jobs).where(eq(jobs.id, id)).then(firstRow))!;

describe("job contracts", () => {
  beforeEach(async () => {
    resetEnv({});
    await useTempDb();
  });

  it("stamps a payload with its version, fills in what has a default, and takes only ids and short instructions", async () => {
    expect(payloadFor("investigate_business", { businessId: "b-1" })).toEqual({ v: 2, businessId: "b-1", mode: "auto", runId: null });
    expect(payloadFor("generate_outreach", { businessId: "b-1", step: 1 })).toEqual({ v: 2, businessId: "b-1", step: 1, feedback: null, opportunityId: null });
    // A job stored under the earlier version is still read as what it was: it names no run and no idea.
    expect(payloadOf("investigate_business", { v: 1, businessId: "b-1", mode: "auto" })).toEqual({ v: 1, businessId: "b-1", mode: "auto" });
    expect(payloadOf("generate_outreach", { businessId: "b-1", step: 0, feedback: null })).toEqual({ v: 1, businessId: "b-1", step: 0, feedback: null });
    // The check of an edited email names the exact text by its digest, never the text.
    expect(() => payloadFor("check_draft", { draftId: "d-1", digest: "the body of the email" })).toThrow(/digest/);
    // Nothing that is not in the contract rides along: no message text, no page, no password.
    expect(() => payloadFor("send_email", { draftId: "d-1", body: "Hello, ..." })).toThrow(InvalidJobPayloadError);
    expect(() => payloadFor("sync_mailbox", { password: "x" })).toThrow(InvalidJobPayloadError);
    expect(() => payloadFor("investigate_business", { businessId: "b-1", mode: "whatever" })).toThrow(/mode/);
    expect(() => payloadFor("generate_outreach", { businessId: "b-1", feedback: "x".repeat(501) })).toThrow(/feedback/);
    expect(() => payloadFor("discover_search", { searchId: "'; drop table jobs; --" })).toThrow(/searchId/);
    // Refused where the mistake is made: nothing is stored.
    await expect(runInWorkspace(A, () => enqueueJob("send_email", { draftId: "d-1", html: "<p>…</p>" }))).rejects.toBeInstanceOf(InvalidJobPayloadError);
    expect(await ownerDb().select().from(jobs)).toEqual([]);
    const { id } = await runInWorkspace(A, () => enqueueJob("process_reply", { inboundId: "in-1" }));
    expect((await rowOf(id)).payload).toEqual({ v: JOB_VERSION.process_reply, inboundId: "in-1" });
  });

  it("leaves a job of a version it does not know for a worker that does, without counting the try", async () => {
    const { id } = await runInWorkspace(A, () => enqueueJob("process_reply", { inboundId: "in-1" }));
    // As a newer release would have written it.
    await ownerDb().update(jobs).set({ payload: { v: 2, inboundId: "in-1", somethingNew: true } }).where(eq(jobs.id, id));
    const claimed = (await claimNextJob("test", ["process_reply"]))!;
    expect(claimed.attempts).toBe(1);
    await runJob(claimed);
    const after = await rowOf(id);
    expect(after).toMatchObject({ status: "queued", attempts: 0, lockedBy: null });
    expect(after.error).toMatch(/does not know version 2/);
    expect(new Date(after.scheduledAt).getTime()).toBeGreaterThan(Date.now() + 30_000);
  });

  it("fails a job whose stored payload does not fit its contract, once and for good", async () => {
    const { id } = await runInWorkspace(A, () => enqueueJob("send_email", { draftId: "d-1" }));
    await ownerDb().update(jobs).set({ payload: { v: 1, draftId: "d-1", body: "smuggled text" } }).where(eq(jobs.id, id));
    await drainQueue(["send_email"]);
    const after = await rowOf(id);
    expect(after.status).toBe("failed");
    expect(after.error).toMatch(/does not fit its contract/);
    expect(() => payloadOf("send_email", { draftId: "d-1" })).not.toThrow(); // a row from before versions is the first version
  });
});

describe("after a failure", () => {
  beforeEach(async () => {
    resetEnv({});
    await useTempDb();
  });

  it("waits longer each time, never all at the same instant, and as long as the provider asked", () => {
    const spread = (attempts: number) => [retryDelayMs(attempts, null, () => 0), retryDelayMs(attempts, null, () => 0.999)];
    expect(spread(1)[0]).toBe(7_500);
    expect(spread(1)[1]).toBeLessThan(12_500);
    expect(spread(3)[0]).toBe(30_000);
    expect(spread(9)).toEqual([225_000, expect.any(Number)]);
    expect(spread(9)[1]).toBeLessThanOrEqual(375_000);
    // "Retry-After: 120": not sooner than asked, a little later at most, and never an hour because a header said so.
    expect(retryDelayMs(1, 120_000, () => 0)).toBe(120_000);
    expect(retryDelayMs(1, 120_000, () => 0.999)).toBeLessThan(150_001);
    expect(retryDelayMs(1, 86_400_000, () => 0)).toBe(900_000);
    // Where the wait comes from: the provider's own header, as a number of seconds or a date, also under a wrapped error.
    expect(retryAfterMsOf({ headers: new Headers({ "retry-after": "30" }) })).toBe(30_000);
    expect(retryAfterMsOf(new Error("wrapped", { cause: { headers: { "retry-after": "5" } } }))).toBe(5_000);
    expect(retryAfterMsOf({ retryAfterMs: 1500 })).toBe(1500);
    expect(retryAfterMsOf(new Error("plain"))).toBeNull();
  });

  it("tries a failure that may pass a limited number of times, then leaves the job failed for a person to look at", async () => {
    const { id } = await runInWorkspace(A, () => enqueueJob("sync_mailbox", {}, { maxAttempts: 2 }));
    const first = (await claimNextJob("test", ["sync_mailbox"]))!;
    expect(await failJob(first, "ECONNRESET", true, 2_000)).toBe("requeued");
    const waiting = await rowOf(id);
    expect(waiting).toMatchObject({ status: "queued", attempts: 1, error: "ECONNRESET" });
    expect(new Date(waiting.scheduledAt).getTime()).toBeGreaterThan(Date.now() + 1_000);
    // Not due yet: nobody takes it.
    expect(await claimNextJob("test", ["sync_mailbox"])).toBeNull();
    await ownerDb().update(jobs).set({ scheduledAt: new Date(Date.now() - 1000).toISOString() }).where(eq(jobs.id, id));
    const second = (await claimNextJob("test", ["sync_mailbox"]))!;
    expect(second.attempts).toBe(2);
    expect(await failJob(second, "ECONNRESET", true)).toBe("failed");
    expect(await rowOf(id)).toMatchObject({ status: "failed", attempts: 2 });
    // A failure that cannot pass is not tried again at all.
    const other = await runInWorkspace(A, () => enqueueJob("process_reply", { inboundId: "in-1" }, { maxAttempts: 5 }));
    expect(await failJob((await claimNextJob("test", ["process_reply"]))!, "not found", false)).toBe("failed");
    expect((await rowOf(other.id)).status).toBe("failed");
  });
});

describe("a worker that dies in the middle", () => {
  beforeEach(async () => {
    resetEnv({ MAIL_PROVIDER: "fake", MAIL_USER: "owner@harbour.example" });
    await useTempDb();
  });

  it("has its job taken up again by the next worker, and the job still runs to one result", async () => {
    const { id } = await runInWorkspace(A, () => enqueueJob("sync_mailbox", {}, { maxAttempts: 3 }));
    // A worker on this machine took the job and its process is gone (a process id no process has).
    const gone = `worker-999999-abc123@${os.hostname()}`;
    expect((await claimNextJob(gone, ["sync_mailbox"]))!.id).toBe(id);
    expect(await rowOf(id)).toMatchObject({ status: "running", lockedBy: gone, attempts: 1 });
    // Nobody else takes a job that is held.
    expect(await claimNextJob("another", ["sync_mailbox"])).toBeNull();
    // The scheduler's round of the next worker notices and puts it back.
    expect(await recoverStaleJobs()).toBe(1);
    expect(await rowOf(id)).toMatchObject({ status: "queued", lockedBy: null });
    expect((await rowOf(id)).error).toMatch(/worker process 999999 is gone/);
    expect(await recoverStaleJobs()).toBe(0);
    expect(await drainQueue(["sync_mailbox"])).toBe(1);
    const done = await rowOf(id);
    expect(["done", "failed"]).toContain(done.status); // a workspace without a mailbox ends it with a plain reason: either way it ended once
    expect(done.attempts).toBe(2);
    expect(await drainQueue(["sync_mailbox"])).toBe(0);
  });

  it("leaves a job held by a worker on another machine alone until it has been silent for long", async () => {
    const { id } = await runInWorkspace(A, () => enqueueJob("sync_mailbox", {}));
    await claimNextJob("worker-4242-zzz999@some-other-host", ["sync_mailbox"]);
    expect(await recoverStaleJobs()).toBe(0);
    await ownerDb().update(jobs).set({ startedAt: new Date(Date.now() - 16 * 60_000).toISOString() }).where(eq(jobs.id, id));
    expect(await recoverStaleJobs()).toBe(1);
    expect((await rowOf(id)).status).toBe("queued");
  });

  it("is seen in the queue's figures: what is due, how long it has waited, what waits for another try", async () => {
    vi.useRealTimers();
    const due = await runInWorkspace(A, () => enqueueJob("process_reply", { inboundId: "in-1" }));
    await ownerDb().update(jobs).set({ scheduledAt: new Date(Date.now() - 125_000).toISOString() }).where(eq(jobs.id, due.id));
    const later = await runInWorkspace(A, () => enqueueJob("sync_mailbox", {}, { maxAttempts: 3 }));
    await failJob((await claimNextJob("test", ["sync_mailbox"]))!, "HTTP 503", true);
    const h = await queueHealth();
    expect(h).toMatchObject({ waiting: 1, backingOff: 1, running: 0 });
    expect(h.oldestWaitingSeconds).toBeGreaterThanOrEqual(120);
    expect(h.oldestWaitingSeconds).toBeLessThan(200);
    // Ended jobs of the last day, by kind: finished, failed, and those that needed more than one try.
    await ownerDb().update(jobs).set({ status: "failed", finishedAt: new Date().toISOString(), attempts: 3 }).where(eq(jobs.id, later.id));
    expect((await queueHealth()).lastDay).toEqual([{ type: "sync_mailbox", finished: 1, failed: 1, retried: 1 }]);
  });
});
