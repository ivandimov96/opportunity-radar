import { desc, eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { searches } from "@/db/schema";
import { listProviders } from "@/lib/discovery";
import { PAGE_SIZE } from "@/lib/discovery/google-maps";
import { getPlaybook, listPlaybooks } from "@/lib/industries";
import { defaultRadiusKm, findPlace, listCountries, listRegions } from "@/lib/geo/world";
import { getConfig } from "@/lib/config";
import { PageHeader } from "@/components/ui";
import { DEFAULT_FILTERS, type RawSearchValues } from "@/lib/search-input";
import { workspaceId } from "@/lib/workspace";
import { getSettings, offersOf } from "@/lib/settings";
import { FindBox, type PastSearch, type Preset } from "./find-box";

export default async function NewSearchPage({ searchParams }: { searchParams: Promise<{ industry?: string; city?: string; region?: string; country?: string }> }) {
  const sp = await searchParams;
  const cfg = getConfig();
  const active = listProviders().filter((p) => p.status === "active");
  const usable = active.filter((p) => p.available).map((p) => p.key);
  const presets: Preset[] = listPlaybooks().filter((p) => p.key !== "generic").map((p) => ({ key: p.key, label: p.label, segments: p.segments.map((s) => ({ key: s.key, label: s.label })) }));
  const settings = await getSettings();
  const db = await getDb();
  const rows = await db.select({ id: searches.id, industry: searches.industry, filters: searches.filters, country: searches.country, city: searches.city, at: searches.createdAt, stats: searches.stats, status: searches.status, maxResults: searches.maxResults }).from(searches).where(eq(searches.workspaceId, await workspaceId())).orderBy(desc(searches.createdAt)).limit(300);
  const past: PastSearch[] = rows.map((r) => ({ id: r.id, what: r.filters?.customCategory?.trim() || getPlaybook(r.industry).label.toLowerCase(), country: r.country, city: r.city, at: r.at, created: r.status === "done" ? (r.stats?.created ?? null) : null }));
  const last = rows[0] ?? null;
  // Who the operator sells to and where (Settings, Your details): the panel starts from it. After a search it
  // starts from that search's kind and country, with the city left to choose: the next one is usually one city on.
  const home = settings.targetPlaces[0] ?? null;
  const country = (sp.country ?? last?.country ?? home?.country ?? settings.allowedCountries[0] ?? "US").toUpperCase();
  const homeTown = !last && !sp.country && home?.city && home.country === country ? (findPlace(home.country, home.region || null, home.city) ?? findPlace(home.country, null, home.city)) : null;
  const lastPreset = last && presets.some((p) => p.key === last.industry) ? last.industry : null;
  // One page of listings is 20; the engine reads as many pages as it is set up for.
  const sizes = Array.from({ length: cfg.SERPER_MAX_PAGES }, (_, i) => (i + 1) * PAGE_SIZE);
  const defaults: RawSearchValues = {
    name: "",
    industry: sp.industry && presets.some((p) => p.key === sp.industry) ? sp.industry : (lastPreset ?? "generic"),
    segments: [],
    keywords: "",
    categoryQuery: "",
    customCategory: sp.industry || lastPreset ? "" : (last?.filters?.customCategory?.trim() ?? settings.targetKinds[0] ?? ""),
    country,
    region: sp.region ?? homeTown?.region ?? "",
    city: sp.city ?? homeTown?.name ?? "",
    areaMode: DEFAULT_FILTERS.areaMode,
    centerLat: "",
    centerLon: "",
    radiusKm: String(DEFAULT_FILTERS.radiusKm),
    maxResults: String(last?.maxResults ?? PAGE_SIZE),
    minReviews: "0",
    minRating: "0",
    requireWebsite: settings.targetNeedsWebsite,
    requirePhone: settings.targetNeedsPhone || DEFAULT_FILTERS.requirePhone,
    excludeChains: DEFAULT_FILTERS.excludeChains,
    skipKnown: DEFAULT_FILTERS.skipKnown,
    // A search only lists unless the person switches research on.
    autoInvestigate: false,
    autoSave: true,
    minLeadScore: String(DEFAULT_FILTERS.minLeadScore),
    autoInvestigateLimit: "10",
    providers: usable,
    offerId: String(last?.filters?.offerId ?? "main"),
    lookFor: "",
    fitCheck: false,
    criteria: "",
  };
  const offers = offersOf(settings).map((o) => ({ id: o.id, name: o.name }));
  return (
    <>
      <PageHeader crumbs={[{ href: "/searches", label: "Searches" }, { label: "Find businesses" }]} title="Find businesses" />
      <FindBox
        kinds={settings.targetKinds}
        presets={presets}
        defaults={defaults}
        home={homeTown ? { name: homeTown.name, country: homeTown.country, region: homeTown.region, population: homeTown.population, lat: homeTown.lat, lon: homeTown.lon, radiusKm: defaultRadiusKm(homeTown.population) } : null}
        countries={listCountries().map((c) => ({ code: c.code, name: c.name }))}
        initialRegions={listRegions(country)}
        allowedCountries={settings.allowedCountries}
        past={past}
        sizes={sizes}
        canResearch={cfg.firecrawl.enabled}
        signs={settings.fitSigns.split(/(?<=[.!?])\s+|\n+/).map((x) => x.trim().replace(/[.]$/, "")).filter((x) => x.length >= 3).slice(0, 6)}
        offers={offers}
        problem={usable.length ? null : (active.find((p) => !p.available)?.reason ?? "No source of business listings is available.")}
      />
    </>
  );
}
