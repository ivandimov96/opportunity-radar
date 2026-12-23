/**
 * A search works towards the number it was asked for: when its filters leave too few, it reads on until
 * enough pass, and it says how that went. Asked not to (a search whose cost is promised beforehand), it
 * reads only the pages the number needs.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { resetEnv, useTempDb } from "../helpers";
import { firstRow, getDb } from "@/db/client";
import { searchCandidates, searches } from "@/db/schema";
import { runDiscovery } from "@/lib/discovery/engine";
import { _setSerperFetch, type SerperPlace } from "@/lib/discovery/google-maps";
import { newId } from "@/lib/ids";
import "@/lib/workspace";

const listing = (i: number, website: boolean): SerperPlace => ({ position: i, title: `Sign Shop ${i}`, placeId: `ChIJfill${i}`, latitude: 30.27 + i * 0.0005, longitude: -97.74, rating: 4.5, ratingCount: 30, type: "Sign shop", address: `${100 + i} Main St, Austin, TX 78701`, phoneNumber: `(512) 555-${String(1000 + i)}`, ...(website ? { website: `https://signshop${i}.example` } : {}) });

describe("a search fills the number it was asked for", () => {
  let calls = 0;
  beforeEach(async () => {
    resetEnv({ SERPER_API_KEY: "k-test", SERPER_MAX_PAGES: "5", SERPER_CREDIT_BUDGET: "2500" });
    await useTempDb();
    calls = 0;
    // Every page holds 20 sign shops; on the first page 8 of them have no website.
    _setSerperFetch((async (_url: string, init?: RequestInit) => {
      calls++;
      const page = Number((JSON.parse(String(init?.body ?? "{}")) as { page?: number }).page ?? 1);
      return new Response(JSON.stringify({ places: Array.from({ length: 20 }, (_, i) => listing((page - 1) * 20 + i, page > 1 || i >= 8)), credits: 3 }), { status: 200, headers: { "content-type": "application/json" } });
    }) as unknown as typeof fetch);
  });
  afterEach(() => _setSerperFetch(null));

  async function search() {
    const db = await getDb();
    const id = newId();
    await db.insert(searches).values({ id, name: "sign makers · Austin", industry: "generic", country: "US", region: "TX", city: "Austin", maxResults: 20, providers: ["google_maps"], requireWebsite: true, autoInvestigate: false, filters: { segments: [], areaMode: "area", radiusKm: 15, requirePhone: false, excludeChains: false, skipKnown: true, minLeadScore: 50, autoInvestigateLimit: null, customCategory: "sign makers", autoSave: false }, status: "running" });
    return { db, row: (await db.select().from(searches).where(eq(searches.id, id)).then(firstRow))! };
  }

  it("reads a second page when the first leaves too few, and delivers the number", async () => {
    const { db, row } = await search();
    const run = await runDiscovery(db, row, { fill: true });
    expect(calls).toBe(2);
    expect(run.stats.total).toBe(20);
    expect(run.stats.fill).toMatchObject({ wanted: 20, got: 20, pagesRead: 2, pageCeiling: 3, stopped: "reached", places: ["Austin"] });
    expect(await db.select().from(searchCandidates).where(eq(searchCandidates.searchId, row.id))).toHaveLength(20);
    expect(run.stats.notes!.join("\n")).toMatch(/Asked for 20: 20 found after 2 page\(s\)/);
  });

  it("not asked to fill, reads only the page the number needs and lists what is left", async () => {
    const { db, row } = await search();
    const run = await runDiscovery(db, row);
    expect(calls).toBe(1);
    expect(run.stats.total).toBe(12);
    expect(run.stats.fill).toBeUndefined();
  });
});
