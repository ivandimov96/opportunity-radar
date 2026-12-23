/**
 * The fit check of a search: only businesses whose website shows every required criterion count towards the
 * number asked for; the search reads on until enough fit or its limit of checks is reached; every check is
 * kept, with its quotes, and one made before for the same criteria is not paid for again.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";

const scraped: string[] = [];
const asked: string[] = [];
const filler = "Our workshop has served local shops, cafes and offices for many years, with careful work, fair prices and friendly advice from start to finish. ".repeat(3);
vi.mock("@/lib/research/firecrawl", async (importOriginal) => {
  const orig = await importOriginal<typeof import("@/lib/research/firecrawl")>();
  return {
    ...orig,
    scrapePage: vi.fn(async (url: string) => {
      scraped.push(url);
      const n = Number(/signshop(\d+)/.exec(url)?.[1] ?? 0);
      // Even numbers make signs; odd ones sell office furniture under a sign-shop name.
      const says = n % 2 === 0 ? "We design and make signs for shop fronts." : "We sell office furniture and nothing else.";
      const html = `<html><head><title>Sign Shop ${n}</title></head><body><h1>Welcome to Sign Shop ${n}</h1><p>${says}</p><p>${n % 4 === 0 ? "We are hiring installers this spring." : ""}</p><p>${filler}</p></body></html>`;
      return { url, finalUrl: url, statusCode: 200, markdown: null, rawHtml: html, links: [], title: `Sign Shop ${n}`, description: null, error: null, credits: 1, ms: 1 };
    }),
  };
});
vi.mock("@/lib/research/robots", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/research/robots")>()), isAllowedByRobots: async () => true }));
vi.mock("@/lib/ai/client", async (importOriginal) => {
  const orig = await importOriginal<typeof import("@/lib/ai/client")>();
  return {
    ...orig,
    callStructured: async (call: { user: string }) => {
      asked.push(call.user);
      const makes = call.user.includes("We design and make signs for shop fronts.");
      const hiring = call.user.includes("We are hiring installers this spring.");
      const answers = [
        { id: "own_site", answer: "yes", quote: "Welcome to Sign Shop" },
        makes ? { id: "kind", answer: "yes", quote: "We design and make signs for shop fronts." } : { id: "kind", answer: "no", quote: "We sell office furniture and nothing else." },
        // A quote that is not on the page: it must not count.
        hiring ? { id: "c1", answer: "yes", quote: "We are hiring installers this spring." } : { id: "c1", answer: "yes", quote: "They are definitely hiring." },
      ];
      return { data: { what: makes ? "A sign maker." : "An office furniture shop.", answers }, model: "test-model", provider: "anthropic", usage: { input: 10, output: 10, cacheRead: 0, cacheWrite: 0, costUsd: 0.0003 } };
    },
  };
});

import { resetEnv, useTempDb } from "../helpers";
import { firstRow, getDb } from "@/db/client";
import { candidateChecks, searchCandidates, searches } from "@/db/schema";
import { runDiscovery } from "@/lib/discovery/engine";
import { _setSerperFetch, type SerperPlace } from "@/lib/discovery/google-maps";
import { criteriaFor, criteriaKey, decide } from "@/lib/discovery/screen";
import { newId } from "@/lib/ids";
import "@/lib/workspace";

const listing = (i: number): SerperPlace => ({ position: i, title: `Sign Shop ${i}`, placeId: `ChIJfit${i}`, latitude: 30.27 + i * 0.0005, longitude: -97.74, rating: 4.5, ratingCount: 30, type: "Sign shop", address: `${100 + i} Main St, Austin, TX 78701`, phoneNumber: `(512) 555-${String(1000 + i)}`, website: `https://signshop${i}.example` });

describe("the fit check of a search", () => {
  beforeEach(async () => {
    resetEnv({ SERPER_API_KEY: "k-test", SERPER_MAX_PAGES: "5", SERPER_CREDIT_BUDGET: "2500", FIRECRAWL_API_KEY: "test", ANTHROPIC_API_KEY: "test-key" });
    await useTempDb();
    scraped.length = 0;
    asked.length = 0;
    _setSerperFetch((async (_url: string, init?: RequestInit) => {
      const page = Number((JSON.parse(String(init?.body ?? "{}")) as { page?: number }).page ?? 1);
      return new Response(JSON.stringify({ places: Array.from({ length: 20 }, (_, i) => listing((page - 1) * 20 + i + 1)), credits: 3 }), { status: 200, headers: { "content-type": "application/json" } });
    }) as unknown as typeof fetch);
  });
  afterEach(() => _setSerperFetch(null));

  async function search(over: { maxResults?: number; criteria?: { text: string; must: boolean }[] } = {}) {
    const db = await getDb();
    const id = newId();
    await db.insert(searches).values({ id, name: "sign makers · Austin", industry: "generic", country: "US", region: "TX", city: "Austin", maxResults: over.maxResults ?? 10, providers: ["google_maps"], requireWebsite: true, autoInvestigate: false, filters: { segments: [], areaMode: "area", radiusKm: 15, requirePhone: false, excludeChains: false, skipKnown: true, minLeadScore: 50, autoInvestigateLimit: null, customCategory: "sign makers", autoSave: false, fitCheck: true, criteria: over.criteria ?? [] }, status: "running" });
    return { db, row: (await db.select().from(searches).where(eq(searches.id, id)).then(firstRow))! };
  }

  it("counts only the ones that fit, reads on until there are enough, and keeps every check with its quotes", async () => {
    const { db, row } = await search();
    const run = await runDiscovery(db, row, { fill: true });
    // Half of each page fits, so ten that fit need more than the first page's ten.
    expect(run.stats.total).toBe(10);
    expect(run.stats.fit).toMatchObject({ fit: expect.any(Number), ceiling: 30 });
    expect(run.stats.fit!.fit).toBeGreaterThanOrEqual(10);
    expect(run.stats.fit!.rejected).toBeGreaterThan(0);
    const listed = await db.select().from(searchCandidates).where(eq(searchCandidates.searchId, row.id));
    expect(listed).toHaveLength(10);
    expect(listed.every((c) => Number(/\d+/.exec(c.name)![0]) % 2 === 0)).toBe(true);
    // No more websites were read than the search may check.
    expect(scraped.length).toBeLessThanOrEqual(30);
    const kept = await db.select().from(candidateChecks);
    expect(kept.length).toBe(scraped.length);
    const one = kept.find((k) => k.outcome === "reject")!;
    expect(one.answers.find((a) => a.id === "kind")).toMatchObject({ answer: "no", quote: "We sell office furniture and nothing else." });
    expect(run.stats.notes!.join("\n")).toMatch(/Fit check: \d+ website\(s\) checked/);
  });

  it("a required line that the page does not show keeps a business out; a quote that is not on the page does not count", async () => {
    const { db, row } = await search({ maxResults: 3, criteria: [{ text: "They are hiring", must: true }] });
    const run = await runDiscovery(db, row, { fill: true });
    // Only every fourth shop says it is hiring; the others' "yes" carried a quote the page does not hold.
    const listed = await db.select().from(searchCandidates).where(eq(searchCandidates.searchId, row.id));
    expect(listed.length).toBeGreaterThan(0);
    expect(listed.every((c) => Number(/\d+/.exec(c.name)![0]) % 4 === 0)).toBe(true);
    expect(run.stats.fit!.unclear).toBeGreaterThan(0);
    const unclear = (await db.select().from(candidateChecks)).find((k) => k.outcome === "unknown")!;
    expect(unclear.answers.find((a) => a.id === "c1")).toMatchObject({ answer: "unknown", quote: null, quoteMissing: true });
    // It stopped at the most it may check: three for each one asked for.
    expect(scraped.length).toBeLessThanOrEqual(9);
  });

  it("does not pay again for a website checked before against the same criteria", async () => {
    const first = await search();
    await runDiscovery(first.db, first.row, { fill: true });
    const paid = scraped.length;
    expect(paid).toBeGreaterThan(0);
    const second = await search();
    const run = await runDiscovery(second.db, second.row, { fill: true });
    expect(scraped.length).toBe(paid);
    expect(run.stats.total).toBe(10);
  });

  it("decides by fixed rules: required shown fits, required contradicted does not, anything else is not enough to tell", () => {
    const c = criteriaFor("sign makers", [{ text: "They are hiring", must: true }, { text: "More than one site", must: false }]);
    const a = (kind: string, c1: string, c2 = "unknown") => [{ id: "own_site", answer: "yes" }, { id: "kind", answer: kind }, { id: "c1", answer: c1 }, { id: "c2", answer: c2 }].map((x) => ({ ...x, text: "", weight: "must", want: "yes", quote: null })) as Parameters<typeof decide>[1];
    expect(decide(c, a("yes", "yes", "yes"))).toMatchObject({ outcome: "match", shouldsMet: 1 });
    expect(decide(c, a("yes", "unknown")).outcome).toBe("unknown");
    expect(decide(c, a("no", "yes")).outcome).toBe("reject");
    // A person's own line is never held against a business: "no" there is "not shown".
    expect(decide(c, a("yes", "no"))).toMatchObject({ outcome: "unknown", why: "Not shown: c1" });
    expect(criteriaKey("Sign makers", [{ text: "They are hiring", must: true }])).toBe(criteriaKey("sign makers ", [{ text: "they are hiring", must: true }]));
    expect(criteriaKey("sign makers", [])).not.toBe(criteriaKey("sign makers", [{ text: "They are hiring", must: true }]));
  });
});
