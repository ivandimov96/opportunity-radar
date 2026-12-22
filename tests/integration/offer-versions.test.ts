/**
 * A search pins the offer as it stood when it was started. What is changed in Settings afterwards does not
 * reach research or emails that are under way; researching a business again does take the new wording.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { firstRow } from "@/db/client";
import { ownerDb, resetEnv, useTempDb } from "../helpers";
import { businesses, offerVersions } from "@/db/schema";
import { upsertCandidate } from "@/lib/discovery/dedupe";
import { moveToCurrentOffer, offerChangedSince, sellerForBusiness, snapshotOffer } from "@/lib/offer-versions";
import { getSettings, saveSettings } from "@/lib/settings";
import { runInWorkspace } from "@/lib/workspace";

const A = "ws-harbour";
const B = "ws-meadow";
const FIRST = "Bookkeeping for small building firms, done monthly.";
const EDITED = "Bookkeeping and payroll for building firms of any size.";
const candidate = { provider: "csv" as const, providerId: "row-1", name: "Fernhill Joinery", website: "https://fernhill.example", city: "Leeds", country: "GB", attribution: "test" };

describe("the offer a search pins", () => {
  let db: Awaited<ReturnType<typeof useTempDb>>;
  const inA = <T>(fn: () => Promise<T>) => runInWorkspace(A, fn);
  const pinOf = async (id: string) => (await ownerDb().select({ id: businesses.id, offerId: businesses.offerId, offerVersionId: businesses.offerVersionId }).from(businesses).where(eq(businesses.id, id)).then(firstRow))!;

  beforeEach(async () => {
    resetEnv({});
    db = await useTempDb();
    await inA(() => saveSettings({ senderName: "Nell Harbour", senderCompany: "Harbour Books", offer: FIRST }));
  });

  it("stores the same offer once, and an edited offer as a new version that leaves the first as it was", async () => {
    const v1 = await inA(async () => snapshotOffer(await getSettings()));
    expect(await inA(async () => snapshotOffer(await getSettings()))).toBe(v1);
    await inA(() => saveSettings({ offer: EDITED }));
    const v2 = await inA(async () => snapshotOffer(await getSettings()));
    expect(v2).not.toBe(v1);
    const rows = await ownerDb().select().from(offerVersions);
    expect(rows.map((r) => r.content.offer).sort()).toEqual([FIRST, EDITED].sort());
    expect(new Set(rows.map((r) => r.digest)).size).toBe(2);
    // Who is writing is not part of a version.
    expect(JSON.stringify(rows)).not.toContain("Nell Harbour");
  });

  it("is never changed or removed: the database refuses both", async () => {
    const v1 = await inA(async () => snapshotOffer(await getSettings()));
    await expect(inA(async () => db.update(offerVersions).set({ digest: "x" }).where(eq(offerVersions.id, v1)))).rejects.toThrow();
    await expect(inA(async () => db.delete(offerVersions).where(eq(offerVersions.id, v1)))).rejects.toThrow();
  });

  it("keeps a business on the version of its search when the offer is edited, while who is writing stays current", async () => {
    const v1 = await inA(async () => snapshotOffer(await getSettings()));
    const { businessId } = await inA(() => upsertCandidate(db, candidate, { industry: "generic", offerVersionId: v1 }));
    expect((await pinOf(businessId)).offerVersionId).toBe(v1);

    await inA(() => saveSettings({ offer: EDITED, senderCompany: "Harbour & Co" }));
    const after = await inA(async () => sellerForBusiness(await pinOf(businessId), await getSettings()));
    expect(after.offerVersionId).toBe(v1);
    expect(after.seller.offer).toBe(FIRST);
    expect(after.seller.company).toBe("Harbour & Co");
    expect(await inA(async () => offerChangedSince(await pinOf(businessId), await getSettings()))).toBe(true);

    // Researching it again is new work, for the offer as it stands now.
    const v2 = await inA(async () => moveToCurrentOffer(businessId, await getSettings()));
    expect(v2).not.toBe(v1);
    expect((await inA(async () => sellerForBusiness(await pinOf(businessId), await getSettings()))).seller.offer).toBe(EDITED);
    expect(await inA(async () => offerChangedSince(await pinOf(businessId), await getSettings()))).toBe(false);
  });

  it("pins a business that came without a search to the offer of its first research", async () => {
    const { businessId } = await inA(() => upsertCandidate(db, candidate, { industry: "generic" }));
    expect((await pinOf(businessId)).offerVersionId).toBeNull();
    const first = await inA(async () => sellerForBusiness(await pinOf(businessId), await getSettings()));
    expect((await pinOf(businessId)).offerVersionId).toBe(first.offerVersionId);
    await inA(() => saveSettings({ offer: EDITED }));
    expect((await inA(async () => sellerForBusiness(await pinOf(businessId), await getSettings()))).seller.offer).toBe(FIRST);
  });

  it("belongs to its workspace: another one neither sees a version nor can point at it", async () => {
    const v1 = await inA(async () => snapshotOffer(await getSettings()));
    expect(await runInWorkspace(B, async () => db.select().from(offerVersions))).toEqual([]);
    await expect(runInWorkspace(B, () => upsertCandidate(db, candidate, { industry: "generic", offerVersionId: v1 }))).rejects.toThrow();
    // The same wording in two workspaces is two versions.
    await runInWorkspace(B, () => saveSettings({ offer: FIRST }));
    const theirs = await runInWorkspace(B, async () => snapshotOffer(await getSettings()));
    expect(theirs).not.toBe(v1);
  });
});
