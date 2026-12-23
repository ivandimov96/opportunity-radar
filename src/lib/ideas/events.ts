/**
 * What happened, once each (funnel_events). The key is the logical event: a retry, a second click or a
 * replayed job writes nothing new. Counts and ids only: never an address, an email's text or a URL.
 */
import { and, eq, sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { funnelEvents } from "@/db/schema";
import { newId } from "@/lib/ids";
import { workspaceId } from "@/lib/workspace";

export const FUNNEL_EVENTS = ["authorized", "found", "probed", "researched", "no_email", "sufficient_evidence", "eligible_idea", "idea_selected", "idea_passed", "idea_watched", "draft_checked", "draft_held", "draft_approved", "submitted", "bounced", "human_reply", "positive_reply", "no_response"] as const;
export type FunnelEvent = (typeof FUNNEL_EVENTS)[number];

export async function recordEvent(event: FunnelEvent, at: { businessId?: string | null; offerVersionId?: string | null; runId?: string | null; unit?: string }, meta: Record<string, string | number | boolean | null> = {}): Promise<void> {
  const db = await getDb();
  // One per business and offer (or per run, or per the unit named): the same thing happening twice is one event.
  const key = [event, at.unit ?? at.businessId ?? at.runId ?? "workspace", at.unit ? "" : (at.offerVersionId ?? "")].join(":");
  await db.insert(funnelEvents).values({ id: newId(), key, event, businessId: at.businessId ?? null, offerVersionId: at.offerVersionId ?? null, runId: at.runId ?? null, meta }).onConflictDoNothing();
}

/** How many of each event, for the acting workspace (optionally one run). */
export async function funnelCounts(runId?: string): Promise<Record<string, number>> {
  const db = await getDb();
  const rows = await db.select({ event: funnelEvents.event, n: sql<number>`count(*)` }).from(funnelEvents).where(and(eq(funnelEvents.workspaceId, await workspaceId()), runId ? eq(funnelEvents.runId, runId) : undefined)).groupBy(funnelEvents.event);
  return Object.fromEntries(rows.map((r) => [r.event, Number(r.n)]));
}
