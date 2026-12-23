/**
 * The search engine: one place that turns a stored search into validated,
 * deduplicated candidates and, when asked, saved businesses.
 *
 *   resolve area once → run each selected provider (isolated; future ones are
 *   refused before any call) → merge records across sources with explicit
 *   rules and confidence → apply the filters with skip counts → rank by lead
 *   score → store candidates (every source kept) → match or save businesses.
 *
 * Nothing here knows how a provider fetches; providers never know about each
 * other, businesses, or the interface.
 */
import { firstRow, batch } from "@/db/client";
import { and, eq, inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { businesses, businessSources, searchCandidates, searchResults, type SearchStats, searches } from "@/db/schema";
import { getConfig } from "@/lib/config";
import { newId, nowIso } from "@/lib/ids";
import { ensureProspect } from "@/lib/pipeline/prospects";
import { leadScore, type LeadHints } from "@/lib/scoring/lead";
import { filtersOf } from "@/lib/search-input";
import { getPlaybook } from "@/lib/industries";
import { recentCheck, storeCheck } from "@/lib/search-checks";
import { resolveSearchArea } from "./area";
import { criteriaFor, criteriaKey, screenCandidate, type ScreenOutcome } from "./screen";
import { haversineKm } from "./cells";
import { upsertCandidate } from "./dedupe";
import { findRemoved } from "@/lib/pipeline/removed";
import { workspaceId } from "@/lib/workspace";
import { PROVIDERS } from "./index";
import { normalizeCity, normalizeName, normalizePhone, normalizeWebsite, websiteDomain } from "./normalize";
import { ProviderError, type BusinessCandidate, type DiscoveryProvider, type DiscoveryProviderKey, type DiscoveryQuery, type ResolvedArea } from "./types";

export type SearchRow = typeof searches.$inferSelect;

export interface MergedCandidate {
  name: string;
  nameNormalized: string;
  category: string | null;
  matchedBy: string[];
  website: string | null;
  websiteDomain: string | null;
  phone: string | null;
  email: string | null;
  street: string | null;
  city: string | null;
  region: string | null;
  postalCode: string | null;
  country: string | null;
  lat: number | null;
  lon: number | null;
  operatingStatus: string | null;
  brand: string | null;
  openingHours: boolean;
  sources: { provider: DiscoveryProviderKey; providerId: string; sourceUrl: string | null; attribution: string; fetchedAt: string | null; matchedBy: string | null; raw?: Record<string, unknown> }[];
  mergeRule: "provider_id" | "domain" | "phone" | "name_proximity" | null;
  mergeConfidence: number | null;
  /** Index of a similar record kept separate (uncertain match). */
  possibleDuplicateOf: number | null;
  /** The record the merged values started from (highest-trust source). */
  primary: BusinessCandidate;
}

const PROVIDER_TRUST: Record<string, number> = { google_maps: 0, overture: 1, osm: 2, csv: 3 };

function tokens(nameNormalized: string): Set<string> {
  return new Set(nameNormalized.split(" ").filter((t) => t.length > 2));
}
function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter++;
  return inter / (a.size + b.size - inter);
}
function dist(a: { lat: number | null; lon: number | null }, b: { lat: number | null; lon: number | null }): number | null {
  if (a.lat == null || a.lon == null || b.lat == null || b.lon == null) return null;
  return haversineKm(a.lat, a.lon, b.lat, b.lon);
}

/**
 * Merge candidates from every source. Rules, in order of trust, each with a confidence:
 *  provider id (1.0, same source record), website domain + within 1 km or similar name (0.95),
 *  phone + within 2 km or similar name (0.9), same normalized name within 250 m (0.85).
 * A similar name within 150 m without any of the above is an uncertain match (0.6): both
 * records stay separate and point at each other for review. Nothing else merges, so two
 * branches of one company with their own addresses stay two businesses.
 */
export function mergeCandidates(input: BusinessCandidate[]): MergedCandidate[] {
  const sorted = [...input].sort((a, b) => (PROVIDER_TRUST[a.provider] ?? 9) - (PROVIDER_TRUST[b.provider] ?? 9));
  const out: MergedCandidate[] = [];
  const byProviderId = new Map<string, number>();
  const byDomain = new Map<string, number[]>();
  const byPhone = new Map<string, number[]>();
  const byGeo = new Map<string, number[]>();
  const geoKey = (lat: number, lon: number) => `${Math.floor(lat / 0.005)}:${Math.floor(lon / 0.005)}`;
  const neighbours = (lat: number | null, lon: number | null): number[] => {
    if (lat == null || lon == null) return [];
    const a = Math.floor(lat / 0.005);
    const b = Math.floor(lon / 0.005);
    const ids: number[] = [];
    for (let da = -1; da <= 1; da++) for (let db = -1; db <= 1; db++) ids.push(...(byGeo.get(`${a + da}:${b + db}`) ?? []));
    return ids;
  };

  for (const c of sorted) {
    const website = normalizeWebsite(c.website);
    const domain = websiteDomain(website);
    const phone = normalizePhone(c.phone);
    const nameNormalized = normalizeName(c.name);
    const toks = tokens(nameNormalized);
    const pid = `${c.provider}:${c.providerId}`;
    const pos = { lat: c.lat ?? null, lon: c.lng ?? null };
    const similar = (m: MergedCandidate) => m.nameNormalized === nameNormalized || jaccard(toks, tokens(m.nameNormalized)) >= 0.5;

    let target: number | null = null;
    let rule: MergedCandidate["mergeRule"] = null;
    let confidence: number | null = null;
    if (byProviderId.has(pid)) {
      target = byProviderId.get(pid)!;
      rule = "provider_id";
      confidence = 1;
    }
    if (target == null && domain) {
      for (const i of byDomain.get(domain) ?? []) {
        const d = dist(pos, out[i]);
        if ((d != null && d <= 1) || (d == null && similar(out[i]))) {
          target = i;
          rule = "domain";
          confidence = 0.95;
          break;
        }
      }
    }
    if (target == null && phone) {
      for (const i of byPhone.get(phone) ?? []) {
        const d = dist(pos, out[i]);
        if ((d != null && d <= 2) || (d == null && similar(out[i]))) {
          target = i;
          rule = "phone";
          confidence = 0.9;
          break;
        }
      }
    }
    let possibleDuplicateOf: number | null = null;
    if (target == null) {
      for (const i of neighbours(pos.lat, pos.lon)) {
        const d = dist(pos, out[i]);
        if (d == null) continue;
        if (out[i].nameNormalized === nameNormalized && d <= 0.25) {
          target = i;
          rule = "name_proximity";
          confidence = 0.85;
          break;
        }
        if (possibleDuplicateOf == null && d <= 0.15 && jaccard(toks, tokens(out[i].nameNormalized)) >= 0.6) possibleDuplicateOf = i;
      }
    }

    const src = { provider: c.provider, providerId: c.providerId, sourceUrl: c.sourceUrl ?? null, attribution: c.attribution, fetchedAt: c.fetchedAt ?? null, matchedBy: c.matchedBy ?? null, raw: c.raw };
    if (target != null) {
      const m = out[target];
      if (!m.sources.some((s) => s.provider === c.provider && s.providerId === c.providerId)) m.sources.push(src);
      if (c.matchedBy && !m.matchedBy.includes(c.matchedBy)) m.matchedBy.push(c.matchedBy);
      m.website = m.website ?? website;
      m.websiteDomain = m.websiteDomain ?? domain;
      m.phone = m.phone ?? phone;
      m.email = m.email ?? c.email?.toLowerCase() ?? null;
      m.street = m.street ?? c.street ?? null;
      m.city = m.city ?? c.city ?? null;
      m.region = m.region ?? c.region ?? null;
      m.postalCode = m.postalCode ?? c.postalCode ?? null;
      m.country = m.country ?? c.country ?? null;
      m.lat = m.lat ?? pos.lat;
      m.lon = m.lon ?? pos.lon;
      m.category = m.category ?? c.category ?? null;
      m.brand = m.brand ?? c.brand ?? null;
      if (c.operatingStatus === "closed") m.operatingStatus = "closed";
      else if (!m.operatingStatus || m.operatingStatus === "unknown") m.operatingStatus = c.operatingStatus ?? m.operatingStatus ?? null;
      m.openingHours = m.openingHours || Boolean((c.raw as { opening_hours?: unknown } | undefined)?.opening_hours);
      if (m.mergeRule == null || (confidence ?? 0) < (m.mergeConfidence ?? 1)) {
        m.mergeRule = rule;
        m.mergeConfidence = confidence;
      }
      if (domain) byDomain.set(domain, [...(byDomain.get(domain) ?? []), target]);
      if (phone) byPhone.set(phone, [...(byPhone.get(phone) ?? []), target]);
      continue;
    }
    const idx = out.length;
    out.push({
      name: c.name.trim(),
      nameNormalized,
      category: c.category ?? null,
      matchedBy: c.matchedBy ? [c.matchedBy] : [],
      website,
      websiteDomain: domain,
      phone,
      email: c.email?.toLowerCase() ?? null,
      street: c.street ?? null,
      city: c.city ?? null,
      region: c.region ?? null,
      postalCode: c.postalCode ?? null,
      country: c.country ?? null,
      lat: pos.lat,
      lon: pos.lon,
      operatingStatus: c.operatingStatus ?? null,
      brand: c.brand ?? null,
      openingHours: Boolean((c.raw as { opening_hours?: unknown } | undefined)?.opening_hours),
      sources: [src],
      mergeRule: null,
      mergeConfidence: null,
      possibleDuplicateOf,
      primary: c,
    });
    byProviderId.set(pid, idx);
    if (domain) byDomain.set(domain, [...(byDomain.get(domain) ?? []), idx]);
    if (phone) byPhone.set(phone, [...(byPhone.get(phone) ?? []), idx]);
    if (pos.lat != null && pos.lon != null) {
      const k = geoKey(pos.lat, pos.lon);
      byGeo.set(k, [...(byGeo.get(k) ?? []), idx]);
    }
  }
  return out;
}

/** Review count and rating from the listing records behind a merged candidate (the record with the most reviews wins). */
export function listingSignals(m: { sources: { raw?: Record<string, unknown> }[] }): { reviewCount: number | null; rating: number | null } {
  let reviewCount: number | null = null;
  let rating: number | null = null;
  for (const s of m.sources) {
    const n = s.raw?.ratingCount;
    if (typeof n === "number" && (reviewCount == null || n > reviewCount)) {
      reviewCount = n;
      rating = typeof s.raw?.rating === "number" ? (s.raw.rating as number) : rating;
    }
  }
  return { reviewCount, rating };
}

/** 0–100: name, coordinates, street, city, phone, website, email. */
export function completenessOf(m: { street: string | null; city: string | null; phone: string | null; website: string | null; email: string | null; lat: number | null }): number {
  const parts = [true, m.lat != null, Boolean(m.street), Boolean(m.city), Boolean(m.phone), Boolean(m.website), Boolean(m.email)];
  return Math.round((parts.filter(Boolean).length / parts.length) * 100);
}

/** A saved business of the acting workspace this merged record corresponds to, by the same rules the saver uses. Another workspace's copy of the same company is never a match. */
export async function findExistingBusiness(db: Db, m: MergedCandidate): Promise<{ id: string; via: "provider_id" | "domain" | "phone" | "name_city" } | null> {
  const mine = eq(businesses.workspaceId, await workspaceId());
  for (const s of m.sources) {
    const row = await db.select({ businessId: businessSources.businessId }).from(businessSources).innerJoin(businesses, eq(businesses.id, businessSources.businessId)).where(and(eq(businessSources.provider, s.provider), eq(businessSources.providerId, s.providerId), mine)).then(firstRow);
    if (row) return { id: row.businessId, via: "provider_id" };
  }
  if (m.websiteDomain) {
    const row = await db.select({ id: businesses.id }).from(businesses).where(and(eq(businesses.websiteDomain, m.websiteDomain), mine)).then(firstRow);
    if (row) return { id: row.id, via: "domain" };
  }
  if (m.phone) {
    const row = await db.select({ id: businesses.id }).from(businesses).where(and(eq(businesses.phone, m.phone), mine)).then(firstRow);
    if (row) return { id: row.id, via: "phone" };
  }
  const cityNorm = normalizeCity(m.city);
  if (m.nameNormalized && cityNorm) {
    const rows = await db.select({ id: businesses.id, city: businesses.city }).from(businesses).where(and(eq(businesses.nameNormalized, m.nameNormalized), mine));
    const hit = rows.find((r) => normalizeCity(r.city) === cityNorm);
    if (hit) return { id: hit.id, via: "name_city" };
  }
  return null;
}

export interface RunOptions {
  signal?: AbortSignal;
  onProgress?: (m: string) => void;
  /** Test seam: replaces the registry. */
  providers?: Partial<Record<DiscoveryProviderKey, DiscoveryProvider>>;
  /**
   * Work towards the number of businesses the search asks for: the source reads on (further pages, then the
   * towns around) until that many pass the filters, within its page limit. Off, the source reads only the
   * pages that number needs, as searches whose cost is promised beforehand rely on.
   */
  fill?: boolean;
}

export interface RunOutcome {
  stats: SearchStats;
  errors: string[];
  /** Saved businesses that qualify for automatic investigation, best lead first. */
  investigable: { id: string; leadScore: number }[];
  /** A retryable provider failure when nothing else answered. */
  retryable: ProviderError | null;
}

const PROVIDER_RANK: Record<string, number> = PROVIDER_TRUST;

/** A search checks at most this many websites for each business it was asked for, and never more than this in all. */
export const FIT_CHECKS_PER_WANTED = 3;
export const FIT_CHECKS_MAX = 90;

/**
 * The fit check of one search run: checks what it is given (a few at a time, each website once, using a check
 * made earlier for the same criteria when there is one), keeps every check, and says how it stands.
 */
function fitChecker(search: SearchRow, kind: string, own: { text: string; must: boolean }[]) {
  const criteria = criteriaFor(kind, own);
  const key = criteriaKey(kind, own);
  const ceiling = Math.min(search.maxResults * FIT_CHECKS_PER_WANTED, FIT_CHECKS_MAX);
  const seen = new Map<string, { outcome: ScreenOutcome; wishes: number }>();
  let paid = 0;
  const outcomeOf = (m: MergedCandidate) => (m.websiteDomain ? (seen.get(m.websiteDomain)?.outcome ?? null) : null);
  return {
    outcomeOf,
    wishes: (m: MergedCandidate) => (m.websiteDomain ? (seen.get(m.websiteDomain)?.wishes ?? 0) : 0),
    count: (ranked: { m: MergedCandidate }[]) => ranked.filter((r) => outcomeOf(r.m) === "match").length,
    spent: () => paid >= ceiling,
    report(ranked: { m: MergedCandidate }[]): NonNullable<SearchStats["fit"]> {
      const n = (o: ScreenOutcome) => ranked.filter((r) => outcomeOf(r.m) === o).length;
      return { key, checked: seen.size, ceiling, fit: n("match"), unclear: n("unknown"), rejected: n("reject"), unreadable: n("dead") };
    },
    async check(ranked: { m: MergedCandidate }[], say: (m: string) => void, signal?: AbortSignal) {
      const todo = ranked.filter((r) => r.m.website && r.m.websiteDomain && !seen.has(r.m.websiteDomain));
      for (let i = 0; i < todo.length; i += 3) {
        signal?.throwIfAborted();
        // Enough already fit, or the most this search may check is used up: nothing more is read.
        if (this.count(ranked) >= search.maxResults || paid >= ceiling) return;
        say(`Checking websites: ${this.count(ranked)} of ${search.maxResults} fit so far`);
        await Promise.all(
          todo.slice(i, i + 3).map(async ({ m }) => {
            const domain = m.websiteDomain!;
            const before = await recentCheck(key, domain);
            if (before) {
              seen.set(domain, { outcome: before.outcome as ScreenOutcome, wishes: before.answers.filter((a) => a.weight === "should" && a.answer === "yes").length });
              return;
            }
            paid++;
            const r = await screenCandidate({ name: m.name, website: m.website!, category: m.category, address: [m.street, m.city, m.region, m.postalCode].filter(Boolean).join(", ") || null, phone: m.phone }, criteria, { signal });
            seen.set(domain, { outcome: r.outcome, wishes: r.shouldsMet });
            await storeCheck({ batch: `search:${search.id}`, profileKey: key, seller: search.name, source: "maps", foundBy: m.primary.matchedBy ?? search.name, position: seen.size, name: m.name, domain, url: m.website!, alive: r.alive, aliveReason: r.aliveReason, outcome: r.outcome, why: r.why, what: r.what, answers: r.answers, credits: r.credits, costUsd: r.costUsd });
          }),
        );
      }
    },
  };
}

type Ranked = { m: MergedCandidate; lead: ReturnType<typeof leadScore>; existing: { id: string; via: string } | null };
type SkipCounts = Partial<Pick<SearchStats, "skippedClosed" | "skippedNoWebsite" | "skippedNoPhone" | "skippedChains" | "skippedReviews" | "skippedRemoved" | "skippedKnown">>;

/**
 * What is left of the merged records once the search's filters have been applied, best lead first. The
 * counts of what was left out are added to `counts`.
 */
async function rankMerged(db: Db, search: SearchRow, merged: MergedCandidate[], counts: SkipCounts): Promise<Ranked[]> {
  const filters = filtersOf(search);
  const ranked: Ranked[] = [];
  for (const m of merged) {
    if (m.operatingStatus === "closed") {
      counts.skippedClosed = (counts.skippedClosed ?? 0) + 1;
      continue;
    }
    if (search.requireWebsite && !m.website) {
      counts.skippedNoWebsite = (counts.skippedNoWebsite ?? 0) + 1;
      continue;
    }
    if (filters.requirePhone && !m.phone) {
      counts.skippedNoPhone = (counts.skippedNoPhone ?? 0) + 1;
      continue;
    }
    const hints: LeadHints = { brand: m.brand, ...listingSignals(m) };
    const lead = leadScore({ name: m.name, industry: search.industry, website: m.website, phone: m.phone, email: m.email, street: m.street, city: m.city, category: m.category }, hints);
    if (filters.excludeChains && lead.kind === "chain") {
      counts.skippedChains = (counts.skippedChains ?? 0) + 1;
      continue;
    }
    // Review limits: a listing that does not show the figure cannot pass a limit set on it.
    if ((filters.minReviews && (hints.reviewCount ?? 0) < filters.minReviews) || (filters.minRating && (hints.rating ?? 0) < filters.minRating)) {
      counts.skippedReviews = (counts.skippedReviews ?? 0) + 1;
      continue;
    }
    // Removed by the operator earlier: never listed or saved again, whatever the filters say.
    if (await findRemoved(db, m)) {
      counts.skippedRemoved = (counts.skippedRemoved ?? 0) + 1;
      continue;
    }
    const existing = await findExistingBusiness(db, m);
    if (filters.skipKnown && existing) {
      counts.skippedKnown = (counts.skippedKnown ?? 0) + 1;
      continue;
    }
    ranked.push({ m, lead, existing });
  }
  return ranked.sort((a, b) => b.lead.score - a.lead.score || (PROVIDER_RANK[a.m.primary.provider] ?? 9) - (PROVIDER_RANK[b.m.primary.provider] ?? 9));
}

export async function runDiscovery(db: Db, search: SearchRow, opts: RunOptions = {}): Promise<RunOutcome> {
  const filters = filtersOf(search);
  const registry = { ...PROVIDERS, ...(opts.providers ?? {}) } as Record<string, DiscoveryProvider | undefined>;
  const stats: SearchStats = { providerResults: {}, notes: [], durationMs: 0, candidates: 0, ranked: 0, created: 0, merged: 0, skippedNoWebsite: 0, skippedNoPhone: 0, skippedChains: 0, skippedKnown: 0, skippedClosed: 0, queuedForInvestigation: 0, area: null, bbox: null, partial: false, cached: "none", releases: {}, saved: 0, total: 0, attribution: [] };
  const errors: string[] = [];
  const startedAt = Date.now();
  const note = (m: string) => stats.notes!.push(m);
  const query: DiscoveryQuery = { industry: search.industry, customCategory: filters.customCategory ?? search.categoryQuery ?? null, categoryQuery: search.categoryQuery, keywords: search.keywords, country: search.country, region: search.region, city: search.city, maxResults: search.maxResults, requireWebsite: search.requireWebsite, segments: filters.segments, areaMode: filters.areaMode, scope: filters.scope, radiusKm: filters.radiusKm, lat: filters.centerLat ?? null, lng: filters.centerLon ?? null };

  // ---- 0. Providers to run: future ones are refused here, before any call.
  const selected = (search.providers as DiscoveryProviderKey[]).filter((k) => k !== "csv");
  const runnable: DiscoveryProvider[] = [];
  for (const key of selected) {
    const p = registry[key];
    if (!p) {
      stats.providerResults[key] = { found: 0, error: "Unknown source" };
      continue;
    }
    if (p.status === "future") {
      stats.providerResults[key] = { found: 0, error: "Planned integration, not available yet; not executed" };
      note(`${p.label}: planned integration, skipped`);
      continue;
    }
    if (p.status === "disabled") {
      stats.providerResults[key] = { found: 0, error: "Source disabled; not executed" };
      note(`${p.label}: disabled, skipped`);
      continue;
    }
    const avail = p.isAvailable();
    if (!avail.available) {
      stats.providerResults[key] = { found: 0, error: avail.reason };
      note(`${p.label}: unavailable (${avail.reason})`);
      continue;
    }
    runnable.push(p);
  }

  // ---- 1. Area, once.
  const needsArea = runnable.some((p) => p.key === "overture" || p.key === "osm");
  let area: ResolvedArea | null = null;
  let areaError: Error | null = null;
  if (needsArea) {
    try {
      area = await resolveSearchArea(query, opts.signal);
      query.area = area;
      stats.area = area.label;
      stats.bbox = area.bbox;
      note(`Area: ${area.label} (${area.source === "typeahead" ? "center from the city list" : area.source === "geocoder" ? "boundary from the geocoder" : "bundled place center"})`);
    } catch (err) {
      areaError = err instanceof Error ? err : new Error(String(err));
      note(`Area could not be resolved: ${areaError.message}`);
    }
  }

  // The fit check, when the search asks for it and the number is being worked towards.
  const fit = opts.fill && filters.fitCheck ? fitChecker(search, filters.customCategory?.trim() || getPlaybook(search.industry).label.toLowerCase(), filters.criteria ?? []) : null;

  // ---- 2. Collect, each source on its own.
  const collected: BusinessCandidate[] = [];
  let retryable: ProviderError | null = null;
  const cachedStates: ("all" | "some" | "none")[] = [];
  for (const p of runnable) {
    opts.signal?.throwIfAborted();
    const t0 = Date.now();
    if (areaError && (p.key === "overture" || p.key === "osm")) {
      stats.providerResults[p.key] = { found: 0, error: areaError.message, durationMs: 0 };
      errors.push(`${p.label}: ${areaError.message}`);
      continue;
    }
    opts.onProgress?.(`Discovering via ${p.label}`);
    try {
      // "Enough" is asked of the same filters the run applies afterwards, on what has been collected so far.
      // With the fit check, what passes the filters is checked on its website first, and only what fits counts.
      const enough = !opts.fill
        ? undefined
        : async (found: BusinessCandidate[]) => {
            const passing = await rankMerged(db, search, mergeCandidates(found), {});
            if (!fit) return passing.length >= search.maxResults;
            await fit.check(passing, (m) => opts.onProgress?.(m), opts.signal);
            return fit.count(passing) >= search.maxResults || fit.spent();
          };
      const result = await p.discover(query, { signal: opts.signal, onProgress: (m) => opts.onProgress?.(`${p.label}: ${m}`), enough });
      if (result.fill) stats.fill = { ...result.fill, wanted: search.maxResults, got: 0 };
      stats.providerResults[p.key] = { found: result.candidates.length, durationMs: Date.now() - t0, cached: result.cached, release: result.release ?? undefined };
      if (result.release) stats.releases![p.key] = result.release;
      if (result.cached) cachedStates.push(result.cached);
      if (!stats.area && result.area) stats.area = result.area;
      if (!stats.attribution.includes(result.attribution)) stats.attribution.push(result.attribution);
      for (const n of result.notes) note(`${p.label}: ${n}`);
      note(`${p.label}: ${result.candidates.length} candidate(s) in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
      collected.push(...result.candidates);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      stats.providerResults[p.key] = { found: 0, error: msg, durationMs: Date.now() - t0 };
      note(`${p.label}: failed after ${((Date.now() - t0) / 1000).toFixed(1)} s: ${msg}`);
      errors.push(`${p.label}: ${msg}`);
      if (err instanceof ProviderError && err.retryable && !retryable) retryable = err;
    }
  }
  const okProviders = Object.values(stats.providerResults).filter((r) => !r.error).length;
  stats.partial = errors.length > 0 && okProviders > 0;
  stats.cached = cachedStates.length && cachedStates.every((c) => c === "all") ? "all" : cachedStates.some((c) => c !== "none") ? "some" : "none";

  // ---- 3. Merge across sources.
  opts.onProgress?.(`Merging ${collected.length} records`);
  const merged = mergeCandidates(collected);
  const mergedAway = collected.length - merged.length;
  stats.candidates = collected.length;
  if (mergedAway) note(`Merged ${mergedAway} duplicate record(s) across sources (${merged.filter((m) => m.sources.length > 1).length} businesses backed by more than one record)`);
  const uncertain = merged.filter((m) => m.possibleDuplicateOf != null).length;
  if (uncertain) note(`${uncertain} possible duplicate(s) kept separate for review`);

  // ---- 4. Filters with skip counts, lead score, rank.
  let ranked = await rankMerged(db, search, merged, stats);
  if (fit) {
    // Only what fits is listed: the ones showing more of what was wished for first, then by lead score.
    stats.fit = fit.report(ranked);
    ranked = ranked.filter((r) => fit.outcomeOf(r.m) === "match").sort((a, b) => fit.wishes(b.m) - fit.wishes(a.m) || b.lead.score - a.lead.score);
    note(`Fit check: ${stats.fit.checked} website(s) checked (at most ${stats.fit.ceiling}): ${stats.fit.fit} fit, ${stats.fit.unclear} not enough to tell, ${stats.fit.rejected} do not fit, ${stats.fit.unreadable} not readable`);
  }
  stats.ranked = ranked.length;
  note(`Ranking: ${merged.length} unique business(es); ${stats.skippedClosed} closed, ${stats.skippedNoWebsite} without website, ${stats.skippedNoPhone} without phone, ${stats.skippedChains} chain(s), ${stats.skippedReviews ?? 0} below the review limits, ${stats.skippedKnown} already known skipped, ${stats.skippedRemoved ?? 0} removed by you earlier; ${ranked.length} ranked by lead score; cap ${search.maxResults}`);
  if (stats.fill) {
    stats.fill.got = Math.min(ranked.length, search.maxResults);
    note(`Asked for ${stats.fill.wanted}: ${stats.fill.got} found after ${stats.fill.pagesRead} page(s) in ${stats.fill.places.join(", ") || "the area"} (${stats.fill.stopped === "reached" ? "enough" : stats.fill.stopped === "exhausted" ? "nothing more to read there" : stats.fill.stopped === "ceiling" ? `the limit of ${stats.fill.pageCeiling} pages` : "the search credits ran out"})`);
  }

  // ---- 5. Store candidates (every source kept), replacing the previous run's.
  const listed = ranked.slice(0, search.maxResults);
  await db.delete(searchCandidates).where(eq(searchCandidates.searchId, search.id));
  const ids = listed.map(() => newId());
  const indexOf = new Map(listed.map((r, i) => [r.m, i]));
  const ts = nowIso();
  const rows = listed.map((r, i) => {
    const dup = r.m.possibleDuplicateOf != null ? indexOf.get(merged[r.m.possibleDuplicateOf]) : undefined;
    return {
      id: ids[i],
      searchId: search.id,
      rank: i + 1,
      name: r.m.name,
      nameNormalized: r.m.nameNormalized,
      category: r.m.category,
      matchedBy: r.m.matchedBy,
      website: r.m.website,
      websiteDomain: r.m.websiteDomain,
      phone: r.m.phone,
      email: r.m.email,
      street: r.m.street,
      city: r.m.city,
      region: r.m.region,
      postalCode: r.m.postalCode,
      country: r.m.country,
      lat: r.m.lat,
      lon: r.m.lon,
      operatingStatus: r.m.operatingStatus,
      brand: r.m.brand,
      kind: r.lead.kind,
      leadScore: r.lead.score,
      leadReasons: r.lead.reasons,
      completeness: completenessOf(r.m),
      sources: r.m.sources.map(({ raw: _raw, ...s }) => s),
      mergeRule: r.m.mergeRule,
      mergeConfidence: r.m.mergeConfidence,
      possibleDuplicateOf: dup != null ? ids[dup] : null,
      businessId: r.existing?.id ?? null,
      savedVia: r.existing ? r.existing.via : null,
      skippedReason: null,
      createdAt: ts,
    };
  });
  const CHUNK = 100;
  for (let i = 0; i < rows.length; i += CHUNK) await batch((db) => rows.slice(i, i + CHUNK).map((r) => db.insert(searchCandidates).values(r)));
  const alreadySaved = rows.filter((r) => r.businessId).length;
  if (alreadySaved) note(`${alreadySaved} listed business(es) already in the database (matched by source id, domain, phone or name + city)`);
  stats.total = rows.length;
  if (ranked.length > rows.length) note(`${ranked.length - rows.length} candidate(s) beyond the cap not listed`);

  // ---- 6. Save (automatically when asked), then hand back what qualifies for investigation.
  const investigable: { id: string; leadScore: number }[] = [];
  if (filters.autoSave !== false && rows.length) {
    opts.onProgress?.(`Saving ${rows.length} businesses`);
    const saved = await saveCandidates(db, search, ids, { listed, candidateIds: ids });
    stats.created = saved.created;
    stats.merged = saved.merged;
    stats.saved = saved.created + saved.merged;
    investigable.push(...saved.investigable);
  }
  stats.durationMs = Date.now() - startedAt;
  return { stats, errors, investigable, retryable };
}

export interface SaveOutcome {
  created: number;
  merged: number;
  investigable: { id: string; leadScore: number }[];
}

/**
 * Save candidates as businesses (dedupe rules apply; every contributing source is
 * recorded), link them to the search, and report which ones qualify for automatic
 * investigation. `ids` = candidate ids; undefined = every listed candidate of the search.
 */
export async function saveCandidates(db: Db, search: SearchRow, ids?: string[], prepared?: { listed: { m: MergedCandidate; lead: ReturnType<typeof leadScore>; existing: { id: string; via: string } | null }[]; candidateIds: string[] }): Promise<SaveOutcome> {
  const filters = filtersOf(search);
  const cfg = getConfig();
  const out: SaveOutcome = { created: 0, merged: 0, investigable: [] };
  const rows = ids ? await db.select().from(searchCandidates).where(and(eq(searchCandidates.searchId, search.id), inArray(searchCandidates.id, ids))) : await db.select().from(searchCandidates).where(eq(searchCandidates.searchId, search.id));
  rows.sort((a, b) => a.rank - b.rank);
  const preparedById = new Map<string, MergedCandidate>();
  if (prepared) prepared.candidateIds.forEach((id, i) => preparedById.set(id, prepared.listed[i].m));
  for (const r of rows) {
    const m = preparedById.get(r.id);
    const primarySource = m?.primary ?? null;
    const sources = r.sources;
    const first = sources[0];
    const candidate: BusinessCandidate = primarySource ?? {
      provider: first.provider as DiscoveryProviderKey,
      providerId: first.providerId,
      name: r.name,
      category: r.category,
      website: r.website,
      phone: r.phone,
      email: r.email,
      street: r.street,
      city: r.city,
      region: r.region,
      postalCode: r.postalCode,
      country: r.country,
      lat: r.lat,
      lng: r.lon,
      sourceUrl: first.sourceUrl,
      attribution: first.attribution,
      operatingStatus: r.operatingStatus,
      brand: r.brand,
    };
    // Merged values (filled from every source) win over the primary record's own gaps.
    const full: BusinessCandidate = { ...candidate, website: r.website ?? candidate.website, phone: r.phone ?? candidate.phone, email: r.email ?? candidate.email, street: r.street ?? candidate.street, city: r.city ?? candidate.city, region: r.region ?? candidate.region, postalCode: r.postalCode ?? candidate.postalCode, country: r.country ?? candidate.country, lat: r.lat ?? candidate.lat, lng: r.lon ?? candidate.lng, category: r.category ?? candidate.category, brand: r.brand ?? candidate.brand, operatingStatus: r.operatingStatus ?? candidate.operatingStatus };
    const extraSources = sources.slice(1).map((s) => ({ provider: s.provider as DiscoveryProviderKey, providerId: s.providerId, sourceUrl: s.sourceUrl, attribution: s.attribution, raw: m?.sources.find((x) => x.provider === s.provider && x.providerId === s.providerId)?.raw ?? null }));
    const outcome = await upsertCandidate(db, full, { industry: search.industry, searchId: search.id, offerId: search.filters?.offerId ?? null, offerVersionId: search.offerVersionId ?? null, researchFocus: search.filters?.lookFor ?? null, leadReasons: r.leadReasons ?? undefined, extraSources });
    if (outcome.wasNew) out.created++;
    else out.merged++;
    await db.insert(searchResults).values({ searchId: search.id, businessId: outcome.businessId, rank: r.rank, wasNew: outcome.wasNew }).onConflictDoNothing();
    await ensureProspect(outcome.businessId);
    await db.update(searchCandidates).set({ businessId: outcome.businessId, savedVia: outcome.wasNew ? "new" : (outcome.matchedBy ?? "existing") }).where(eq(searchCandidates.id, r.id));
    const biz = await db.select().from(businesses).where(eq(businesses.id, outcome.businessId)).then(firstRow);
    if (biz) {
      const stored = leadScore(biz, { brand: biz.brand, reviewCount: biz.reviewCount, rating: biz.rating });
      if (biz.leadScore !== stored.score || biz.kind !== stored.kind) await db.update(businesses).set({ leadScore: stored.score, kind: stored.kind, leadReasons: stored.reasons }).where(eq(businesses.id, biz.id));
      if (search.autoInvestigate && stored.kind !== "chain" && stored.score >= filters.minLeadScore && ["new", "no_website", "failed"].includes(biz.status) && (biz.website || cfg.RESEARCH_FIND_WEBSITE)) out.investigable.push({ id: biz.id, leadScore: stored.score });
    }
  }
  out.investigable.sort((a, b) => b.leadScore - a.leadScore);
  return out;
}
