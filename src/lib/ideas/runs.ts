/**
 * A bounded run: the seller's confirmed permission to spend on a few businesses, and nothing beyond it.
 *
 * "Research up to 5 businesses" writes one row: who confirmed it, for which search and offer, how many
 * businesses, the ceilings that were shown, and when it lapses. Every research job of the idea-first flow
 * takes a place in a run before it is queued, in one statement that cannot take a place that is not there
 * (two clicks for the last place: one gets it), and looks at the run again before it spends. Cancelling a
 * run stops what has not started. Nothing refills a run: fewer good results than places is a valid outcome.
 *
 * The plan's limits and the product's budgets still apply on top (src/lib/usage, src/lib/spend/ledger.ts):
 * a run never widens them.
 */
import { and, desc, eq, gt, lt, sql } from "drizzle-orm";
import { getDb, firstRow } from "@/db/client";
import { runAuthorizations } from "@/db/schema";
import { getConfig } from "@/lib/config";
import { newId, nowIso } from "@/lib/ids";
import { workspaceId } from "@/lib/workspace";
import { maxCostUsd, priceKnown } from "@/lib/ai/usage";
import { modelFor } from "@/lib/ai/client";

export const RUN_POLICY_VERSION = "run-1";
/** How many businesses a first sample researches at most. */
export const SAMPLE_SIZE = 5;
export const MAX_RUN_SIZE = 20;
/** A confirmation is for now: what has not started a day later is not started on its strength. */
export const RUN_TTL_HOURS = 24;
/** One page of listings is enough to find a handful of candidates. */
export const SAMPLE_SEARCH_PAGES = 1;

export type Run = typeof runAuthorizations.$inferSelect;
export interface RunCeilings {
  searchCredits: number;
  crawlCredits: number;
  aiUsd: number;
}

/** The research prompt and a site's pages, at their largest: what one research call can cost at most. */
const RESEARCH_INPUT_CHARS = 70_000;
const RESEARCH_OUTPUT_TOKENS = 8_000;

/**
 * The most a run of `n` businesses can cost, per provider. A local calculation: nothing is called.
 * `aiUsd` is null when the price of the model in use is not known: then the run is refused, not guessed.
 */
export function ceilingsFor(n: number, opts: { withSearch: boolean }): { ceilings: RunCeilings; known: boolean } {
  const cfg = getConfig();
  const perBusinessCrawl = cfg.RESEARCH_MAX_PAGES + 1; // the pages, and one look for a moved website
  const model = modelFor("investigate");
  const one = cfg.ai.enabled ? maxCostUsd(model, RESEARCH_INPUT_CHARS, RESEARCH_OUTPUT_TOKENS) : 0;
  const known = !cfg.ai.enabled || priceKnown(model);
  return { ceilings: { searchCredits: opts.withSearch ? SAMPLE_SEARCH_PAGES * 3 : 0, crawlCredits: n * perBusinessCrawl, aiUsd: Math.round(n * one * 100) / 100 }, known };
}

export async function authorizeRun(input: { actorUserId: string; kind: "search_sample" | "single"; searchId?: string | null; offerVersionId?: string | null; maxResearch: number }): Promise<Run> {
  const n = Math.max(1, Math.min(MAX_RUN_SIZE, Math.round(input.maxResearch)));
  const { ceilings, known } = ceilingsFor(n, { withSearch: input.kind === "search_sample" });
  if (!known) throw new Error("The price of the model in use is not known, so the most this could cost cannot be said. Nothing was started.");
  const db = await getDb();
  const id = newId();
  await db.insert(runAuthorizations).values({ id, actorUserId: input.actorUserId, kind: input.kind, searchId: input.searchId ?? null, offerVersionId: input.offerVersionId ?? null, maxResearch: n, ceilings, policyVersion: RUN_POLICY_VERSION, expiresAt: new Date(Date.now() + RUN_TTL_HOURS * 3_600_000).toISOString() });
  return (await db.select().from(runAuthorizations).where(eq(runAuthorizations.id, id)).then(firstRow))!;
}

export async function getRun(runId: string): Promise<Run | null> {
  const db = await getDb();
  return (await db.select().from(runAuthorizations).where(and(eq(runAuthorizations.id, runId), eq(runAuthorizations.workspaceId, await workspaceId()))).then(firstRow)) ?? null;
}

/** The latest run confirmed for a search, if any. */
export async function runForSearch(searchId: string): Promise<Run | null> {
  const db = await getDb();
  return (await db.select().from(runAuthorizations).where(and(eq(runAuthorizations.searchId, searchId), eq(runAuthorizations.workspaceId, await workspaceId()))).orderBy(desc(runAuthorizations.createdAt)).limit(1).then(firstRow)) ?? null;
}

export const runIsOpen = (run: Pick<Run, "status" | "expiresAt">, now = new Date()): boolean => run.status === "active" && new Date(run.expiresAt).getTime() > now.getTime();

/**
 * Takes one place in a run. One statement: the place is taken only while the run is active, not lapsed and
 * not full, so two requests for the last place cannot both get it. False = no place (say why with `whyClosed`).
 */
export async function takePlace(runId: string): Promise<boolean> {
  const db = await getDb();
  const res = await db
    .update(runAuthorizations)
    .set({ reserved: sql`${runAuthorizations.reserved} + 1` })
    .where(and(eq(runAuthorizations.id, runId), eq(runAuthorizations.workspaceId, await workspaceId()), eq(runAuthorizations.status, "active"), gt(runAuthorizations.expiresAt, nowIso()), lt(runAuthorizations.reserved, runAuthorizations.maxResearch)));
  return Boolean(res.rowCount);
}

/** Gives a place back: the research it was taken for did not start (cancelled, refused by a budget, not needed). */
export async function releasePlace(runId: string): Promise<void> {
  const db = await getDb();
  await db.update(runAuthorizations).set({ reserved: sql`${runAuthorizations.reserved} - 1` }).where(and(eq(runAuthorizations.id, runId), gt(runAuthorizations.reserved, runAuthorizations.done)));
}

/** One research of the run came to an end (whatever it found). */
export async function placeDone(runId: string): Promise<void> {
  const db = await getDb();
  await db.update(runAuthorizations).set({ done: sql`${runAuthorizations.done} + 1` }).where(and(eq(runAuthorizations.id, runId), lt(runAuthorizations.done, runAuthorizations.reserved)));
  await db.update(runAuthorizations).set({ status: "finished" }).where(and(eq(runAuthorizations.id, runId), eq(runAuthorizations.status, "active"), eq(runAuthorizations.done, runAuthorizations.maxResearch)));
}

/** Stops a run: what is already being researched finishes, nothing more starts. */
export async function cancelRun(runId: string): Promise<boolean> {
  const db = await getDb();
  const res = await db.update(runAuthorizations).set({ status: "cancelled", cancelledAt: nowIso() }).where(and(eq(runAuthorizations.id, runId), eq(runAuthorizations.workspaceId, await workspaceId()), eq(runAuthorizations.status, "active")));
  return Boolean(res.rowCount);
}

export function whyClosed(run: Run | null, now = new Date()): string {
  if (!run) return "This research has no confirmed scope.";
  if (run.status === "cancelled") return "You stopped this run; nothing more is researched under it.";
  if (new Date(run.expiresAt).getTime() <= now.getTime()) return "The confirmation for this run has lapsed (it holds for a day). Preview and confirm again to continue.";
  if (run.reserved >= run.maxResearch) return `This run was confirmed for ${run.maxResearch} ${run.maxResearch === 1 ? "business" : "businesses"} and all of them are used.`;
  return "This run is closed.";
}

/** The most one written and checked email can cost: the writer's call and the reader's, each at its ceiling. Null when the price is not known. */
export function emailCeilingUsd(): number | null {
  const cfg = getConfig();
  if (!cfg.ai.enabled) return null;
  const model = modelFor("outreach");
  if (!priceKnown(model)) return null;
  return Math.ceil((maxCostUsd(model, 14_000, 6_000) + maxCostUsd(model, 10_000, 6_000)) * 100) / 100;
}
