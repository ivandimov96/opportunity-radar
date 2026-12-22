/**
 * Proofs the migration brief asks for beside the row-level ones (tests/pg/tenant-isolation.test.ts):
 * the same company in two workspaces, branches of one company on one website, and a job that carries an id
 * of another workspace.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { firstRow } from "@/db/client";
import { ownerDb, resetEnv, useTempDb } from "../helpers";
import { businesses, jobs } from "@/db/schema";
import { upsertCandidate } from "@/lib/discovery/dedupe";
import type { BusinessCandidate } from "@/lib/discovery/types";
import { enqueueJob } from "@/lib/jobs/queue";
import { drainQueue } from "@/lib/jobs/worker";
import { runInWorkspace } from "@/lib/workspace";

const A = "ws-harbour";
const B = "ws-meadow";
const listing = (over: Partial<BusinessCandidate>): BusinessCandidate => ({ provider: "google_maps", providerId: "p-1", name: "Fernhill Joinery", website: "https://fernhill.example", phone: "0113 496 0101", city: "Leeds", country: "GB", attribution: "test", ...over });

describe("one company, several workspaces and several branches", () => {
  let db: Awaited<ReturnType<typeof useTempDb>>;
  beforeEach(async () => {
    resetEnv({});
    db = await useTempDb();
  });
  const add = (ws: string, c: BusinessCandidate) => runInWorkspace(ws, () => upsertCandidate(db, c, { industry: "generic" }));

  it("keeps the same website in two workspaces as two businesses that never meet", async () => {
    const a = await add(A, listing({}));
    const b = await add(B, listing({}));
    expect(a.wasNew && b.wasNew).toBe(true);
    expect(b.businessId).not.toBe(a.businessId);
    const rows = await ownerDb().select().from(businesses);
    expect(rows.map((r) => [r.workspaceId, r.websiteDomain]).sort()).toEqual([[A, "fernhill.example"], [B, "fernhill.example"]]);
  });

  it("does not merge branches in different towns because they share a website and a phone number", async () => {
    const leeds = await add(A, listing({}));
    const york = await add(A, listing({ providerId: "p-2", city: "York" }));
    expect(york.wasNew).toBe(true);
    expect(york.businessId).not.toBe(leeds.businessId);
    // The same branch found again (another source, same town) is still the one business.
    const again = await add(A, listing({ provider: "csv", providerId: "row-9" }));
    expect(again).toMatchObject({ wasNew: false, businessId: leeds.businessId, matchedBy: "domain" });
    // A listing that names no town cannot be told apart: it joins the first business on that website.
    const nowhere = await add(A, listing({ provider: "csv", providerId: "row-10", city: null }));
    expect(nowhere).toMatchObject({ wasNew: false, businessId: leeds.businessId });
    expect((await ownerDb().select().from(businesses)).map((r) => r.city).sort()).toEqual(["Leeds", "York"]);
  });

  it("refuses a job that carries a business of another workspace, and leaves that business as it was", async () => {
    const theirs = await add(A, listing({}));
    const before = (await ownerDb().select().from(businesses).where(eq(businesses.id, theirs.businessId)).then(firstRow))!;
    // Queued by workspace B with A's id in the payload (a forged request): it runs as B, where that business does not exist.
    const { id } = await runInWorkspace(B, () => enqueueJob("investigate_business", { businessId: theirs.businessId, mode: "auto" }, { maxAttempts: 1 }));
    await drainQueue(["investigate_business"]);
    const job = (await ownerDb().select().from(jobs).where(eq(jobs.id, id)).then(firstRow))!;
    expect(job.workspaceId).toBe(B);
    expect(job.status).toBe("failed");
    expect(job.error ?? "").toMatch(/not found/);
    const after = (await ownerDb().select().from(businesses).where(eq(businesses.id, theirs.businessId)).then(firstRow))!;
    expect(after).toEqual(before);
  });
});
