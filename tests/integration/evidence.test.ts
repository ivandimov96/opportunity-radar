/**
 * Evidence in the database: a page version and a quote are written once and never changed, a fact points at
 * evidence of its own business, and an email is written only from quotes that still hold.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { ownerDb, resetEnv, useTempDb } from "../helpers";
import { businesses, evidence, facts, investigations, observations, pages } from "@/db/schema";
import { newId } from "@/lib/ids";
import { EXTRACTION_VERSION, locateQuote, textDigest } from "@/lib/research/evidence";
import { evidenceStates, evidenceThatHolds } from "@/lib/research/evidence-store";
import { runInWorkspace } from "@/lib/workspace";

const A = "ws-harbour";
const B = "ws-meadow";
const TEXT = "Fernhill Joinery. We schedule a free in-home estimate for every kitchen. Call us on weekdays.";

describe("evidence in the database", () => {
  let db: Awaited<ReturnType<typeof useTempDb>>;
  const inA = <T>(fn: () => Promise<T>) => runInWorkspace(A, fn);
  const seed = () =>
    inA(async () => {
      const [biz, inv, page, ev] = [newId(), newId(), newId(), newId()];
      await db.insert(businesses).values({ id: biz, name: "Fernhill Joinery", nameNormalized: "fernhill joinery", industry: "generic", firstProvider: "csv" });
      await db.insert(investigations).values({ id: inv, businessId: biz, status: "done" });
      await db.insert(pages).values({ id: page, investigationId: inv, businessId: biz, url: "https://fernhill.example/", kind: "home", text: TEXT, textDigest: textDigest(TEXT), extractionVersion: EXTRACTION_VERSION, language: "en-GB" });
      const at = locateQuote("We schedule a free in-home estimate for every kitchen.", TEXT)!;
      await db.insert(evidence).values({ id: ev, businessId: biz, pageId: page, quote: at.quote, startOffset: at.start, endOffset: at.end, textDigest: textDigest(TEXT) });
      await db.insert(observations).values({ id: newId(), businessId: biz, investigationId: inv, ref: "o1", kind: "process", statement: "Kitchens start with a free estimate at home.", evidenceQuote: at.quote, evidenceId: ev, sourceUrl: "https://fernhill.example/" });
      return { biz, inv, page, ev };
    });

  beforeEach(async () => {
    resetEnv({});
    db = await useTempDb();
  });

  it("refuses to change a page version or a quote once written", async () => {
    const s = await seed();
    await expect(inA(async () => db.update(pages).set({ text: "Something else entirely." }).where(eq(pages.id, s.page)))).rejects.toThrow();
    await expect(inA(async () => db.update(evidence).set({ quote: "We promise everything." }).where(eq(evidence.id, s.ev)))).rejects.toThrow();
    expect(await inA(() => evidenceThatHolds(s.biz))).toEqual(new Set([s.ev]));
    // The slice of the stored text is the stored quote, as the database holds them.
    const row = (await ownerDb().select().from(evidence))[0];
    expect((await ownerDb().select().from(pages))[0].text!.slice(row.startOffset, row.endOffset)).toBe(row.quote);
    await expect(inA(async () => db.insert(evidence).values({ id: newId(), businessId: s.biz, pageId: s.page, quote: "x", startOffset: 5, endOffset: 5, textDigest: "d" }))).rejects.toThrow();
  });

  it("lets a fact lose its evidence with the page it was read from, and says so instead of going on as if nothing happened", async () => {
    const s = await seed();
    // The research run is removed (researching again replaces it): its page versions and their evidence go with it.
    await inA(async () => db.delete(investigations).where(eq(investigations.id, s.inv)));
    expect(await ownerDb().select().from(evidence)).toEqual([]);
    expect((await ownerDb().select().from(observations))[0]).toMatchObject({ evidenceId: null });
    expect(await inA(() => evidenceThatHolds(s.biz))).toEqual(new Set());
  });

  it("notices a page whose text is not the one its quote was taken from (written around the application)", async () => {
    const s = await seed();
    await ownerDb().update(pages).set({ text: TEXT.replace("free", "paid") }).where(eq(pages.id, s.page));
    expect([...(await inA(() => evidenceStates(s.biz))).values()]).toEqual(["changed_page"]);
    expect(await inA(() => evidenceThatHolds(s.biz))).toEqual(new Set());
  });

  it("keeps evidence inside its workspace and its business", async () => {
    const s = await seed();
    expect(await runInWorkspace(B, async () => db.select().from(evidence))).toEqual([]);
    // Another workspace cannot hang a fact of its own on this evidence.
    await runInWorkspace(B, async () => {
      const biz = newId();
      await db.insert(businesses).values({ id: biz, name: "Other", nameNormalized: "other", industry: "generic", firstProvider: "csv" });
      await expect(db.insert(facts).values({ id: newId(), businessId: biz, key: "services", status: "verified", value: "x", evidenceId: s.ev, method: "ai" })).rejects.toThrow();
    });
  });
});
