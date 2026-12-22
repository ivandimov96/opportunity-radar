import { firstRow } from "@/db/client";
import { and, eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { businesses, businessSources } from "@/db/schema";
import { newId, nowIso } from "@/lib/ids";
import type { BusinessCandidate } from "./types";
import { normalizeCity, normalizeEmail, normalizeName, normalizePhone, normalizeWebsite, websiteDomain } from "./normalize";
import { leadScore } from "@/lib/scoring/lead";
import { workspaceId } from "@/lib/workspace";

export type UpsertOutcome = { businessId: string; wasNew: boolean; matchedBy?: "provider_id" | "domain" | "name_city" | "phone" };

/**
 * Match rules, in order of trust:
 *  1. Same provider + provider id (exact identity).
 *  2. Same website domain (not an aggregator domain).
 *  3. Same normalized phone.
 *  4. Same normalized name + city.
 * A match merges missing fields only; it never overwrites values already present.
 * Only businesses of the acting workspace can match: two workspaces each keep
 * their own copy of the same company.
 */
export async function upsertCandidate(
  db: Db,
  c: BusinessCandidate,
  ctx: { industry: string; searchId?: string | null; /** The offer and the research focus of the search that found it: kept on a new business only. */ offerId?: string | null; offerVersionId?: string | null; researchFocus?: string | null; fixedId?: string; leadReasons?: string[]; extraSources?: { provider: BusinessCandidate["provider"]; providerId: string; sourceUrl: string | null; attribution: string; raw: Record<string, unknown> | null }[] },
): Promise<UpsertOutcome> {
  const website = normalizeWebsite(c.website);
  const domain = websiteDomain(website);
  const phone = normalizePhone(c.phone);
  const email = normalizeEmail(c.email);
  const nameNormalized = normalizeName(c.name);
  const city = c.city?.trim() || null;
  const cityNorm = normalizeCity(city);

  let existingId: string | null = null;
  let matchedBy: UpsertOutcome["matchedBy"];
  const ws = await workspaceId();
  const mine = eq(businesses.workspaceId, ws);

  const bySource = await db
    .select({ businessId: businessSources.businessId })
    .from(businessSources)
    .innerJoin(businesses, eq(businesses.id, businessSources.businessId))
    .where(and(eq(businessSources.provider, c.provider), eq(businessSources.providerId, c.providerId), mine))
    .then(firstRow);
  if (bySource) {
    existingId = bySource.businessId;
    matchedBy = "provider_id";
  }
  // A shared website or phone number alone does not make two listings one business: a company with several
  // branches has one website and often one number. They are the same business only when nothing says they
  // are in different towns. A branch elsewhere stays a business of its own.
  const sameTown = (rows: { id: string; city: string | null }[]) => rows.find((r) => normalizeCity(r.city) === cityNorm) ?? (cityNorm ? rows.find((r) => !normalizeCity(r.city)) : rows[0]);
  if (!existingId && domain) {
    const row = sameTown(await db.select({ id: businesses.id, city: businesses.city }).from(businesses).where(and(eq(businesses.websiteDomain, domain), mine)).orderBy(businesses.createdAt));
    if (row) {
      existingId = row.id;
      matchedBy = "domain";
    }
  }
  if (!existingId && phone) {
    const row = sameTown(await db.select({ id: businesses.id, city: businesses.city }).from(businesses).where(and(eq(businesses.phone, phone), mine)).orderBy(businesses.createdAt));
    if (row) {
      existingId = row.id;
      matchedBy = "phone";
    }
  }
  if (!existingId && nameNormalized && cityNorm) {
    const rows = await db
      .select({ id: businesses.id, city: businesses.city })
      .from(businesses)
      .where(and(eq(businesses.nameNormalized, nameNormalized), mine));
    const hit = rows.find((r) => normalizeCity(r.city) === cityNorm);
    if (hit) {
      existingId = hit.id;
      matchedBy = "name_city";
    }
  }

  // Listing rating and review count (Google Maps): verifiable signals kept on the business.
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const rating = num(c.raw?.rating);
  const reviewCount = num(c.raw?.ratingCount);

  const ts = nowIso();
  if (existingId) {
    const cur = (await db.select().from(businesses).where(eq(businesses.id, existingId)).then(firstRow))!;
    await db.update(businesses)
      .set({
        website: cur.website ?? website,
        websiteDomain: cur.websiteDomain ?? domain,
        websiteSource: cur.website ? cur.websiteSource : website ? c.provider : null,
        phone: cur.phone ?? phone,
        email: cur.email ?? email,
        street: cur.street ?? c.street ?? null,
        city: cur.city ?? city,
        region: cur.region ?? c.region ?? null,
        postalCode: cur.postalCode ?? c.postalCode ?? null,
        country: cur.country ?? c.country ?? null,
        lat: cur.lat ?? c.lat ?? null,
        lng: cur.lng ?? c.lng ?? null,
        category: cur.category ?? c.category ?? null,
        operatingStatus: c.operatingStatus && c.operatingStatus !== "unknown" ? c.operatingStatus : cur.operatingStatus,
        brand: cur.brand ?? c.brand ?? null,
        rating: reviewCount != null && reviewCount >= (cur.reviewCount ?? 0) ? (rating ?? cur.rating) : cur.rating,
        reviewCount: Math.max(reviewCount ?? 0, cur.reviewCount ?? 0) || null,
        leadReasons: ctx.leadReasons ?? cur.leadReasons,
        updatedAt: ts,
      })
      .where(eq(businesses.id, existingId));
    if (matchedBy !== "provider_id") {
      await db.insert(businessSources)
        .values({
          id: newId(), workspaceId: ws,
          businessId: existingId,
          provider: c.provider,
          providerId: c.providerId,
          sourceUrl: c.sourceUrl ?? null,
          attribution: c.attribution,
          searchId: ctx.searchId ?? null,
          raw: c.raw ?? null,
        })
        .onConflictDoNothing();
    }
    await addSources(db, existingId, ctx);
    return { businessId: existingId, wasNew: false, matchedBy };
  }

  const id = ctx.fixedId ?? newId();
  const lead = leadScore({ name: c.name, industry: ctx.industry, website, phone, email, street: c.street, city, category: c.category }, { brand: c.brand, reviewCount, rating });
  await db.insert(businesses)
    .values({
      id,
      workspaceId: ws,
      offerId: ctx.offerId ?? null,
      offerVersionId: ctx.offerVersionId ?? null,
      researchFocus: ctx.researchFocus?.trim() || null,
      leadScore: lead.score,
      kind: lead.kind,
      websiteSource: website ? c.provider : null,
      leadReasons: ctx.leadReasons ?? lead.reasons,
      operatingStatus: c.operatingStatus ?? null,
      brand: c.brand ?? null,
      rating,
      reviewCount,
      emailSource: email ? (c.provider === "csv" ? "manual" : "listing") : null,
      emailStatus: email ? "unchecked" : null,
      name: c.name.trim(),
      nameNormalized,
      industry: ctx.industry,
      category: c.category ?? null,
      website,
      websiteDomain: domain,
      phone,
      email,
      street: c.street ?? null,
      city,
      region: c.region ?? null,
      postalCode: c.postalCode ?? null,
      country: c.country ?? null,
      lat: c.lat ?? null,
      lng: c.lng ?? null,
      firstProvider: c.provider,
      status: website ? "new" : "no_website",
      statusMessage: website ? null : "No website on record",
      createdAt: ts,
      updatedAt: ts,
    });
  await db.insert(businessSources)
    .values({
      id: newId(), workspaceId: ws,
      businessId: id,
      provider: c.provider,
      providerId: c.providerId,
      sourceUrl: c.sourceUrl ?? null,
      attribution: c.attribution,
      searchId: ctx.searchId ?? null,
      raw: c.raw ?? null,
    })
    // The unique index on (provider, provider id) still spans all workspaces. When another workspace already
    // holds this listing, this copy is saved without its source row instead of failing half-way; it is then
    // recognised again by website, phone or name and city. Goes away when the index is made per workspace.
    .onConflictDoNothing();
  await addSources(db, id, ctx);
  return { businessId: id, wasNew: true };
}

/** Every other source record that contributed to a merged candidate is kept as provenance. */
async function addSources(db: Db, businessId: string, ctx: { searchId?: string | null; extraSources?: { provider: BusinessCandidate["provider"]; providerId: string; sourceUrl: string | null; attribution: string; raw: Record<string, unknown> | null }[] }) {
  const ws = await workspaceId();
  for (const s of ctx.extraSources ?? []) {
    await db.insert(businessSources).values({ id: newId(), workspaceId: ws, businessId, provider: s.provider, providerId: s.providerId, sourceUrl: s.sourceUrl, attribution: s.attribution, searchId: ctx.searchId ?? null, raw: s.raw }).onConflictDoNothing();
  }
}
