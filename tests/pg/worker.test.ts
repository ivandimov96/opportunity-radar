/**
 * The worker on a real PostgreSQL: Graphile Worker's own schema, the restricted enqueue function, the
 * worker's own database role, and two workers at once. (SQLite or a mock could prove none of this.)
 */
import { beforeEach, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import pg from "pg";
import { LOCAL_WORKER_ROLE, batch, getDb, localUrl } from "@/db/client";
import { FIRST_WORKSPACE_ID, jobs } from "@/db/schema";
import { runGraphileOnce } from "@/lib/jobs/graphile";
import { enqueueJob, wakeJob } from "@/lib/jobs/queue";
import { newId } from "@/lib/ids";
import { runInWorkspace } from "@/lib/workspace";
import { ownerDb, resetEnv, useTempDb } from "../helpers";

const A = "ws-harbour";
const B = "ws-meadow";
const databaseName = () => new URL(process.env.DATABASE_URL!).pathname.slice(1);
const workerUrl = () => localUrl(databaseName(), LOCAL_WORKER_ROLE);
const queued = async () => (await ownerDb().execute(sql`select t.identifier as task_identifier, j.payload->>'jobId' as job, q.queue_name, j.key from graphile_worker._private_jobs j join graphile_worker._private_tasks t on t.id = j.task_id left join graphile_worker._private_job_queues q on q.id = j.job_queue_id order by j.id`)).rows;
const row = async (id: string) => (await ownerDb().select().from(jobs).where(eq(jobs.id, id)))[0];
/** The database's own words for a refusal (the driver's error sits under the query builder's). */
const refusal = async (p: PromiseLike<unknown>): Promise<string> => {
  try {
    await p;
  } catch (e) {
    const err = e as Error & { cause?: Error };
    return `${err.message} | ${err.cause?.message ?? ""}`;
  }
  return "(not refused)";
};

describe("the worker process and its queue", () => {
  beforeEach(async () => {
    resetEnv({});
    await useTempDb();
  });

  it("stores a job and schedules it together, with nothing in the payload but its id", async () => {
    const { id } = await runInWorkspace(A, () => enqueueJob("sync_mailbox", {}, { maxAttempts: 1 }));
    expect(await row(id)).toMatchObject({ status: "queued", workspaceId: A });
    // One email at a time and one inbox read at a time per workspace: those jobs share a queue of their workspace.
    expect(await queued()).toEqual([{ task_identifier: "run_job", job: id, queue_name: `mail:${A}`, key: `job:${id}` }]);
    const other = await runInWorkspace(B, () => enqueueJob("investigate_business", { businessId: "nobody" }));
    // Heavy work has two lanes per workspace: at most two of one customer's jobs run at a time, whatever the worker's room.
    expect((await queued())[1]).toMatchObject({ task_identifier: "run_job", job: other.id, key: `job:${other.id}`, queue_name: expect.stringMatching(new RegExp(`^work:${B}:[01]$`)) });
    const many: { id: string }[] = [];
    for (let i = 0; i < 12; i++) many.push(await runInWorkspace(A, () => enqueueJob("investigate_business", { businessId: `b-${i}` })));
    const lanes = new Set((await queued()).filter((q) => many.some((m) => m.id === q.job)).map((q) => q.queue_name));
    expect([...lanes].sort()).toEqual([`work:${A}:0`, `work:${A}:1`]);
    // What lightly follows a reply has no lane of its own.
    const reply = await runInWorkspace(A, () => enqueueJob("process_reply", { inboundId: "in-1" }));
    expect((await queued()).find((q) => q.job === reply.id)!.queue_name).toBeNull();
  });

  it("leaves neither the job nor its schedule when the transaction fails", async () => {
    const id = newId();
    const failing = runInWorkspace(A, () =>
      batch((tx) => [tx.insert(jobs).values({ id, type: "sync_mailbox", payload: {} }), tx.execute(sql`select public.radar_enqueue(${id})`), tx.execute(sql`select 1 / 0`)]),
    );
    expect(await refusal(failing)).toMatch(/division by zero/);
    expect(await row(id)).toBeUndefined();
    expect(await queued()).toEqual([]);
  });

  it("gives the web application no way into the queue except its own jobs", async () => {
    const mine = await runInWorkspace(A, () => enqueueJob("sync_mailbox", {}));
    const db = await getDb();
    // Graphile's tables and its add_job are out of reach of the application's role.
    expect(await refusal(db.execute(sql`select * from graphile_worker.jobs`))).toMatch(/permission denied/);
    expect(await refusal(db.execute(sql`select graphile_worker.add_job('run_job', '{"jobId":"x"}'::json)`))).toMatch(/permission denied/);
    expect(await refusal(db.execute(sql`select graphile_worker.add_job('anything_else')`))).toMatch(/permission denied/);
    // Another workspace cannot schedule this job; nobody can schedule one that does not exist or is not queued.
    expect(await refusal(runInWorkspace(B, () => wakeJob(mine.id)))).toMatch(/no queued job/);
    expect(await refusal(runInWorkspace(A, () => wakeJob("no-such-job")))).toMatch(/no queued job/);
    await ownerDb().update(jobs).set({ status: "done" }).where(eq(jobs.id, mine.id));
    expect(await refusal(runInWorkspace(A, () => wakeJob(mine.id)))).toMatch(/no queued job/);
    // The enqueue function is not open to everyone.
    const grants = await ownerDb().execute(sql`select has_function_privilege('public', 'public.radar_enqueue(text)', 'execute') as open_to_all, has_function_privilege('radar_app', 'public.radar_enqueue(text)', 'execute') as app`);
    expect(grants.rows[0]).toEqual({ open_to_all: false, app: true });
  });

  it("runs as a role that can work the queue and nothing more", async () => {
    const c = new pg.Client({ connectionString: workerUrl() });
    await c.connect();
    try {
      const who = await c.query("select current_user, (select rolsuper or rolbypassrls or rolcreatedb or rolcreaterole from pg_roles where rolname = current_user) as powerful");
      expect(who.rows[0]).toEqual({ current_user: LOCAL_WORKER_ROLE, powerful: false });
      await expect(c.query("create table sneaky (id int)")).rejects.toThrow(/permission denied/);
      await expect(c.query("alter table jobs disable row level security")).rejects.toThrow(/must be owner/);
      // Bound by the same row-level security as the application: no workspace, no rows.
      expect((await c.query("select count(*)::int as n from businesses")).rows[0].n).toBe(0);
    } finally {
      await c.end();
    }
  });

  it("runs a queued job once, as its own workspace, and records the outcome on the job", async () => {
    // The product's own workspace with the in-memory mailbox of the tests: reading an empty inbox succeeds.
    resetEnv({ MAIL_PROVIDER: "fake", MAIL_USER: "sender@radar.example" });
    const { id } = await runInWorkspace(FIRST_WORKSPACE_ID, () => enqueueJob("sync_mailbox", {}, { maxAttempts: 1 }));
    await runGraphileOnce(workerUrl());
    const done = await row(id);
    expect(done).toMatchObject({ status: "done", attempts: 1, workspaceId: FIRST_WORKSPACE_ID, error: null });
    expect(done.lockedBy).toBeNull();
    expect(await queued()).toEqual([]);
    // Told again about a job that is finished: nothing to take, nothing happens.
    await ownerDb().execute(sql`select graphile_worker.add_job('run_job', ${JSON.stringify({ jobId: id })}::json)`);
    await runGraphileOnce(workerUrl());
    expect(await row(id)).toMatchObject({ status: "done", attempts: 1 });
  });

  it("keeps one logical result when the job is announced twice and two workers run at once", async () => {
    const { id } = await runInWorkspace(A, () => enqueueJob("investigate_business", { businessId: "nobody" }, { maxAttempts: 1 }));
    await runInWorkspace(A, () => wakeJob(id)); // same key: replaces the first announcement
    expect(await queued()).toHaveLength(1);
    // A second announcement without the key, as a repeated delivery would look.
    await ownerDb().execute(sql`select graphile_worker.add_job('run_job', ${JSON.stringify({ jobId: id })}::json)`);
    expect(await queued()).toHaveLength(2);
    await Promise.all([runGraphileOnce(workerUrl()), runGraphileOnce(workerUrl())]);
    // The business does not exist, so the job fails; what matters is that it was attempted exactly once.
    expect(await row(id)).toMatchObject({ status: "failed", attempts: 1 });
    expect(await queued()).toEqual([]);
  });

  it("does not run a job that was cancelled while it waited, nor one that is not due", async () => {
    const cancelled = await runInWorkspace(A, () => enqueueJob("sync_mailbox", {}));
    await ownerDb().update(jobs).set({ status: "cancelled" }).where(eq(jobs.id, cancelled.id));
    const later = await runInWorkspace(A, () => enqueueJob("investigate_business", { businessId: "nobody" }, { delayMs: 3_600_000 }));
    await runGraphileOnce(workerUrl());
    expect(await row(cancelled.id)).toMatchObject({ status: "cancelled", attempts: 0 });
    expect(await row(later.id)).toMatchObject({ status: "queued", attempts: 0 });
    // The one that is not due is still scheduled, for its time.
    expect((await queued()).map((q) => q.job)).toEqual([later.id]);
  });

  it("schedules a retry from the job's own row after a failure that may pass", async () => {
    const { id } = await runInWorkspace(A, () => enqueueJob("sync_mailbox", {}, { maxAttempts: 3 }));
    const { claimJob, failJob } = await import("@/lib/jobs/queue");
    const job = (await claimJob(id, "worker-test"))!;
    expect(await failJob(job, "timeout", true)).toBe("requeued");
    const again = await row(id);
    expect(again).toMatchObject({ status: "queued", attempts: 1 });
    expect(new Date(again.scheduledAt).getTime()).toBeGreaterThan(Date.now());
    const scheduled = await ownerDb().execute(sql`select run_at > now() as later from graphile_worker._private_jobs where key = ${`job:${id}`}`);
    expect(scheduled.rows).toEqual([{ later: true }]);
  });
});
