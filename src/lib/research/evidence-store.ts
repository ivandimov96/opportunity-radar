/**
 * Stored evidence, checked again before it is used (src/lib/research/evidence.ts has the rules): which of a
 * business's quotes still equal the slice of the page version they were taken from.
 */
import { eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { evidence, pages } from "@/db/schema";
import { checkEvidence, type EvidenceState } from "./evidence";

/** Every piece of evidence of a business with what a fresh check says about it. */
export async function evidenceStates(businessId: string): Promise<Map<string, EvidenceState>> {
  const db = await getDb();
  const rows = await db
    .select({ id: evidence.id, quote: evidence.quote, startOffset: evidence.startOffset, endOffset: evidence.endOffset, textDigest: evidence.textDigest, pageText: pages.text, pageDigest: pages.textDigest })
    .from(evidence)
    .leftJoin(pages, eq(pages.id, evidence.pageId))
    .where(eq(evidence.businessId, businessId));
  return new Map(rows.map((r) => [r.id, checkEvidence(r, r.pageText == null ? null : { text: r.pageText, textDigest: r.pageDigest })]));
}

/** The ids of the evidence that still holds. */
export async function evidenceThatHolds(businessId: string): Promise<Set<string>> {
  return new Set([...(await evidenceStates(businessId))].filter(([, state]) => state === "valid").map(([id]) => id));
}
