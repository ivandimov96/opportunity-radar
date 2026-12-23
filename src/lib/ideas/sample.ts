/**
 * "Research up to 5 businesses": one search and a bounded run, started by a person who saw what it can cost.
 *
 * The preview is a local calculation: nothing is called to work it out. A place that could mean several
 * places is asked about, never widened quietly. Fewer than five good results is a valid outcome; nothing
 * refills a run and nothing promises five emails.
 */
import { getDb } from "@/db/client";
import { searches } from "@/db/schema";
import { getConfig } from "@/lib/config";
import type { DiscoveryProviderKey } from "@/lib/discovery/types";
import { countryName, regionName, searchPlaces, type Place } from "@/lib/geo/world";
import { newId } from "@/lib/ids";
import { enqueueJob } from "@/lib/jobs/queue";
import { snapshotOffer } from "@/lib/offer-versions";
import { DEFAULT_FILTERS } from "@/lib/search-input";
import { getSettings } from "@/lib/settings";
import { room } from "@/lib/usage";
import { workspaceId } from "@/lib/workspace";
import { recordEvent } from "./events";
import { authorizeRun, ceilingsFor, SAMPLE_SIZE, type RunCeilings } from "./runs";

export type PlaceAnswer = { status: "one"; place: Place } | { status: "many"; options: Place[] } | { status: "none" };

/** Which place a typed name means. Several places of that name: the person chooses; none: said so. Never a silent guess. */
export function resolvePlace(text: string, country?: string | null, region?: string | null): PlaceAnswer {
  const q = text.trim();
  if (!q) return { status: "none" };
  const exact = searchPlaces(country || null, region || null, q, 12).filter((p) => p.name.toLowerCase() === q.toLowerCase() || p.asciiName.toLowerCase() === q.toLowerCase());
  if (!exact.length) return { status: "none" };
  if (exact.length === 1) return { status: "one", place: exact[0] };
  return { status: "many", options: exact.sort((a, b) => b.population - a.population).slice(0, 6) };
}
export const placeLabel = (p: Pick<Place, "name" | "region" | "country">) => [p.name, p.region ? regionName(p.country, p.region) : null, countryName(p.country)].filter(Boolean).join(", ");

export interface SamplePreview {
  n: number;
  ceilings: RunCeilings;
  /** False when the price of the model in use is not known: then nothing may be started. */
  priceKnown: boolean;
  searchesLeft: number | null;
  researchLeft: number | null;
  planLabel: string;
  /** Why this cannot be started as it stands; null when it can. */
  blocked: string | null;
  providers: string[];
}

/** What a sample of `n` may cost at most, and what is left of the plan. Local: nothing is called. */
export async function previewSample(n = SAMPLE_SIZE): Promise<SamplePreview> {
  const cfg = getConfig();
  const [searchRoom, researchRoom] = await Promise.all([room("searches"), room("research")]);
  const size = Math.max(1, Math.min(n, Number.isFinite(researchRoom.left) ? researchRoom.left : n));
  const { ceilings, known } = ceilingsFor(size, { withSearch: true });
  const blocked = !cfg.googleMaps.enabled
    ? "Finding businesses is not set up on this installation yet."
    : !cfg.firecrawl.enabled
      ? "Reading websites is not set up on this installation yet."
      : searchRoom.left < 1
        ? searchRoom.reason
        : researchRoom.left < 1
          ? researchRoom.reason
          : !known
            ? "The price of the model in use is not known, so the most this could cost cannot be said. Nothing can be started until it is."
            : null;
  return { n: size, ceilings, priceKnown: known, searchesLeft: Number.isFinite(searchRoom.left) ? searchRoom.left : null, researchLeft: Number.isFinite(researchRoom.left) ? researchRoom.left : null, planLabel: searchRoom.plan.label, blocked, providers: ["Google Maps listings (Serper)", "Website reading (Firecrawl)", ...(cfg.ai.enabled ? ["Research model"] : [])] };
}

/** Starts the one search and confirms its run. Returns the search to watch. */
export async function startSample(input: { actorUserId: string; kind: string; place: Place; lookFor?: string | null; n?: number }): Promise<{ ok: true; searchId: string } | { ok: false; error: string }> {
  const kind = input.kind.replace(/\s+/g, " ").trim().slice(0, 80);
  if (kind.length < 3) return { ok: false, error: "Say what kind of business to look for." };
  const preview = await previewSample(input.n ?? SAMPLE_SIZE);
  if (preview.blocked) return { ok: false, error: preview.blocked };
  const db = await getDb();
  const settings = await getSettings();
  const offerVersionId = await snapshotOffer(settings, null);
  const id = newId();
  const p = input.place;
  await db.insert(searches).values({
    id,
    workspaceId: await workspaceId(),
    offerVersionId,
    name: `${kind} · ${placeLabel(p)}`.slice(0, 120),
    industry: "generic",
    categoryQuery: kind,
    keywords: null,
    country: p.country,
    region: p.region,
    city: p.name,
    maxResults: 20,
    requireWebsite: true,
    autoInvestigate: true,
    // Businesses already held are left out; what the research should look for travels with the search.
    filters: { ...DEFAULT_FILTERS, skipKnown: true, autoInvestigateLimit: preview.n, lookFor: input.lookFor?.replace(/\s+/g, " ").trim().slice(0, 300) || undefined },
    providers: ["google_maps"] as DiscoveryProviderKey[],
    status: "queued",
  });
  const run = await authorizeRun({ actorUserId: input.actorUserId, kind: "search_sample", searchId: id, offerVersionId, maxResearch: preview.n });
  await recordEvent("authorized", { runId: run.id, offerVersionId, unit: `run:${run.id}` }, { max: run.maxResearch });
  await enqueueJob("discover_search", { searchId: id }, { idempotencyKey: `discover:${id}` });
  return { ok: true, searchId: id };
}
