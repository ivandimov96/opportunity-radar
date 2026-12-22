/**
 * The offer a piece of work is done for, pinned (the migration brief, Phase 2: "a search selects exactly one
 * offer; snapshot the inputs and versions so later edits cannot silently change in-flight work").
 *
 * - Starting a search stores the offer as it stands then (`snapshotOffer`) and names that version.
 * - A business found by the search keeps the version; one that came another way (a CSV, by hand) gets the
 *   current one at its first research.
 * - Research, emails and the reply reader take what is sold from that version (`sellerForBusiness`), so an
 *   edit in Settings changes nothing that is under way. WHO is writing (name, company) is not part of a
 *   version: it is always the current one, as the signature is.
 * - Researching a business again is new work: it moves to the current version (`moveToCurrentOffer`).
 *
 * A version is stored once per content (the digest) and never changed: the database refuses an update.
 */
import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { firstRow, getDb } from "@/db/client";
import { businesses, offerVersions, type OfferContent } from "@/db/schema";
import { newId, nowIso } from "@/lib/ids";
import { sellerOf, type SellerProfile } from "@/lib/seller";
import type { AppSettings } from "@/lib/settings";

const CONTENT_KEYS = ["offer", "result", "sellsTo", "leavesOut", "sizes", "fitSigns", "examples", "proof", "firstStep", "offerId", "offerName", "kind", "buildsSoftware", "isDefault"] as const satisfies readonly (keyof OfferContent)[];

/** What the offer says, without who is writing. Keys in a fixed order, so the same content always has the same digest. */
export function offerContentOf(seller: SellerProfile): OfferContent {
  const all = seller as unknown as Record<string, unknown>;
  return Object.fromEntries(CONTENT_KEYS.map((k) => [k, all[k]])) as OfferContent;
}

export const offerDigest = (content: OfferContent): string => createHash("sha256").update(JSON.stringify(CONTENT_KEYS.map((k) => [k, content[k]]))).digest("hex");

/** Stores the offer as it stands now (once per content) and returns the version's id. */
export async function snapshotOffer(settings: AppSettings, offerId?: string | null): Promise<string> {
  const content = offerContentOf(sellerOf(settings, offerId));
  const digest = offerDigest(content);
  const db = await getDb();
  const same = and(eq(offerVersions.offerId, content.offerId), eq(offerVersions.digest, digest));
  const known = await db.select({ id: offerVersions.id }).from(offerVersions).where(same).then(firstRow);
  if (known) return known.id;
  await db.insert(offerVersions).values({ id: newId(), offerId: content.offerId, digest, content, createdAt: nowIso() }).onConflictDoNothing();
  // Two at once store one: whoever lost the race reads the winner's row.
  return (await db.select({ id: offerVersions.id }).from(offerVersions).where(same).then(firstRow))!.id;
}

type BusinessOffer = { id: string; offerId: string | null; offerVersionId: string | null };

/**
 * The seller for a business: what is sold from the version the business is pinned to, who is writing from
 * the current settings. A business without a version is pinned to the current one here.
 */
export async function sellerForBusiness(biz: BusinessOffer, settings: AppSettings): Promise<{ seller: SellerProfile; offerVersionId: string; digest: string }> {
  const db = await getDb();
  const live = sellerOf(settings, biz.offerId);
  if (biz.offerVersionId) {
    const pinned = await db.select().from(offerVersions).where(eq(offerVersions.id, biz.offerVersionId)).then(firstRow);
    if (pinned) return { seller: { ...live, ...(pinned.content as unknown as Partial<SellerProfile>), name: live.name, company: live.company }, offerVersionId: pinned.id, digest: pinned.digest };
  }
  const offerVersionId = await snapshotOffer(settings, biz.offerId);
  await db.update(businesses).set({ offerVersionId }).where(eq(businesses.id, biz.id));
  return { seller: live, offerVersionId, digest: offerDigest(offerContentOf(live)) };
}

/** Moves a business to the offer as it stands now (researching it again is new work). Returns the version's id. */
export async function moveToCurrentOffer(businessId: string, settings: AppSettings): Promise<string | null> {
  const db = await getDb();
  const biz = await db.select({ id: businesses.id, offerId: businesses.offerId }).from(businesses).where(eq(businesses.id, businessId)).then(firstRow);
  if (!biz) return null;
  const offerVersionId = await snapshotOffer(settings, biz.offerId);
  await db.update(businesses).set({ offerVersionId }).where(eq(businesses.id, businessId));
  return offerVersionId;
}

/** Whether the offer was edited since the business was pinned to its version (the business page says so). */
export async function offerChangedSince(biz: BusinessOffer, settings: AppSettings): Promise<boolean> {
  if (!biz.offerVersionId) return false;
  const db = await getDb();
  const pinned = await db.select({ digest: offerVersions.digest }).from(offerVersions).where(eq(offerVersions.id, biz.offerVersionId)).then(firstRow);
  return Boolean(pinned) && pinned!.digest !== offerDigest(offerContentOf(sellerOf(settings, biz.offerId)));
}
