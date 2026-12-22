/**
 * How long what was read from websites is kept (the migration brief, Phase 8: "do not keep complete sites
 * indefinitely; expired proof must not silently remain verified").
 *
 * A research run keeps the pages it read (their text and HTML) so that a business can be analysed again
 * without paying to read its site twice, and so that every fact can be traced to the words it rests on. That
 * need ends: after RESEARCH_RETENTION_DAYS a run that has been replaced by a newer one is deleted with its
 * page versions. The newest finished run of a business is always kept, however old: the facts shown for the
 * business rest on it.
 *
 * When page versions go, the evidence taken from them goes with them (the database does that), and a fact
 * that rested on it no longer has any: it is left out of emails until the business is researched again.
 */
import { and, eq, lt, ne, notInArray } from "drizzle-orm";
import { getDb } from "@/db/client";
import { investigations } from "@/db/schema";
import { getConfig } from "@/lib/config";
import { getState, setState } from "@/lib/settings";

const SWEEP_EVERY_MS = 24 * 3_600_000;
const KEY = "research.retentionSweptAt";

/** Deletes the acting workspace's research runs that are past their time. Returns how many went. */
export async function sweepOldResearch(now = new Date(), retentionDays = getConfig().RESEARCH_RETENTION_DAYS): Promise<number> {
  const db = await getDb();
  const cutoff = new Date(now.getTime() - retentionDays * 86_400_000).toISOString();
  // The newest finished run per business: never deleted.
  const done = await db.select({ id: investigations.id, businessId: investigations.businessId, startedAt: investigations.startedAt }).from(investigations).where(eq(investigations.status, "done"));
  const newestOf = new Map<string, { id: string; startedAt: string }>();
  for (const r of done) if (!newestOf.has(r.businessId) || newestOf.get(r.businessId)!.startedAt < r.startedAt) newestOf.set(r.businessId, r);
  const keep = [...newestOf.values()].map((r) => r.id);
  const old = await db
    .delete(investigations)
    .where(and(lt(investigations.startedAt, cutoff), ne(investigations.status, "running"), keep.length ? notInArray(investigations.id, keep) : undefined))
    .returning({ id: investigations.id });
  return old.length;
}

/** Once a day per workspace, from the scheduler's round. */
export async function sweepOldResearchDaily(now = new Date()): Promise<number> {
  const last = await getState<{ at: string }>(KEY);
  if (last && now.getTime() - new Date(last.at).getTime() < SWEEP_EVERY_MS) return 0;
  await setState(KEY, { at: now.toISOString() });
  return sweepOldResearch(now);
}
