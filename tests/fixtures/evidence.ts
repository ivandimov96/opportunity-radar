/**
 * For fixtures that write facts and observations by hand: gives each quote the page version and the evidence
 * row the product itself would have written (src/lib/research/evidence.ts), so the fixture's research is
 * usable the way real research is. A quote that is on a page the fixture stored is placed there; one whose
 * page the fixture did not store gets a page version holding just those words.
 */
import { and, eq, isNull } from "drizzle-orm";
import { getDb } from "@/db/client";
import { evidence, facts, investigations, observations, pages } from "@/db/schema";
import { newId } from "@/lib/ids";
import { EXTRACTION_VERSION, locateQuote, textDigest } from "@/lib/research/evidence";

export async function attachEvidence(businessId: string): Promise<number> {
  const db = await getDb();
  const wanting = [
    ...(await db.select({ id: facts.id, quote: facts.evidenceQuote, url: facts.sourceUrl, inv: facts.investigationId }).from(facts).where(and(eq(facts.businessId, businessId), eq(facts.status, "verified"), eq(facts.method, "ai"), isNull(facts.evidenceId)))).map((r) => ({ ...r, table: "facts" as const })),
    ...(await db.select({ id: observations.id, quote: observations.evidenceQuote, url: observations.sourceUrl, inv: observations.investigationId }).from(observations).where(and(eq(observations.businessId, businessId), isNull(observations.evidenceId)))).map((r) => ({ ...r, table: "observations" as const })),
  ];
  let fixtureRun: string | null = null;
  let made = 0;
  for (const w of wanting) {
    if (!w.quote || !w.url) continue;
    const stored = (await db.select({ id: pages.id, text: pages.text }).from(pages).where(and(eq(pages.businessId, businessId), eq(pages.url, w.url)))).find((p) => p.text && locateQuote(w.quote!, p.text));
    let page = stored ? { id: stored.id, text: stored.text! } : null;
    if (!page) {
      let inv = w.inv;
      if (!inv) {
        if (!fixtureRun) {
          fixtureRun = newId();
          await db.insert(investigations).values({ id: fixtureRun, businessId, status: "done" });
        }
        inv = fixtureRun;
      }
      page = { id: newId(), text: w.quote };
      await db.insert(pages).values({ id: page.id, investigationId: inv, businessId, url: w.url, kind: "other", statusCode: 200, text: page.text, textDigest: textDigest(page.text), extractionVersion: EXTRACTION_VERSION, renderer: "stored", credits: 0 });
    }
    const at = locateQuote(w.quote, page.text)!;
    const id = newId();
    await db.insert(evidence).values({ id, businessId, pageId: page.id, quote: at.quote, startOffset: at.start, endOffset: at.end, textDigest: textDigest(page.text) });
    if (w.table === "facts") await db.update(facts).set({ evidenceId: id, evidenceQuote: at.quote }).where(eq(facts.id, w.id));
    else await db.update(observations).set({ evidenceId: id, evidenceQuote: at.quote }).where(eq(observations.id, w.id));
    made++;
  }
  return made;
}
