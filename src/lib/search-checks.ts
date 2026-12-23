/**
 * Businesses checked against a seller's criteria before any research (table `candidate_checks`), and what a
 * person said about each. Reading and labelling only: nothing here costs anything or starts any work.
 */
import { and, asc, desc, eq, gte } from "drizzle-orm";
import { getDb } from "@/db/client";
import { candidateChecks } from "@/db/schema";
import { newId, nowIso } from "@/lib/ids";
import { workspaceId } from "@/lib/workspace";

export type CheckRow = typeof candidateChecks.$inferSelect;
export const CHECK_OUTCOMES = ["match", "unknown", "reject", "dead"] as const;
export type CheckOutcome = (typeof CHECK_OUTCOMES)[number];

/** Every check of the acting workspace, in the order they were found: by seller, then source, then position. */
export async function listChecks(): Promise<CheckRow[]> {
  const db = await getDb();
  return db.select().from(candidateChecks).where(eq(candidateChecks.workspaceId, await workspaceId())).orderBy(asc(candidateChecks.profileKey), asc(candidateChecks.source), asc(candidateChecks.position));
}

/** A person's reading of one check. `value` null takes the label back. Returns false when the row is not there. */
export async function labelCheck(id: string, field: "fits" | "isAlive", value: "yes" | "no" | null): Promise<boolean> {
  const db = await getDb();
  const rows = await db
    .update(candidateChecks)
    .set(field === "fits" ? { fits: value, labelledAt: nowIso() } : { isAlive: value, labelledAt: nowIso() })
    .where(and(eq(candidateChecks.id, id), eq(candidateChecks.workspaceId, await workspaceId())))
    .returning({ id: candidateChecks.id });
  return rows.length > 0;
}

/** A check made for the same criteria and website not long ago: used again, so nothing is paid for twice. */
export async function recentCheck(criteriaKey: string, domain: string, days = 30): Promise<CheckRow | null> {
  const db = await getDb();
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const rows = await db.select().from(candidateChecks).where(and(eq(candidateChecks.workspaceId, await workspaceId()), eq(candidateChecks.profileKey, criteriaKey), eq(candidateChecks.domain, domain), gte(candidateChecks.createdAt, since))).orderBy(desc(candidateChecks.createdAt)).limit(1);
  return rows[0] ?? null;
}

/** Keeps a check. The same website twice in one batch is the same row. */
export async function storeCheck(row: Omit<typeof candidateChecks.$inferInsert, "id" | "workspaceId">): Promise<void> {
  const db = await getDb();
  await db.insert(candidateChecks).values({ id: newId(), ...row }).onConflictDoNothing();
}

export interface CheckTally {
  checked: number;
  byOutcome: Record<CheckOutcome, number>;
  /** Rows a person has said "fits" or "does not fit" about. */
  labelled: number;
  /** Of the labelled matches: how many a person agreed fit. */
  matchesLabelled: number;
  matchesRight: number;
  /** Of the labelled rejections: how many a person said fit after all (wrongly thrown out). */
  rejectsLabelled: number;
  rejectsWrong: number;
  /** Of the labelled unknowns: how many fit. */
  unknownsLabelled: number;
  unknownsFit: number;
  credits: number;
  costUsd: number;
}

/** Counts for a set of checks: what the check said, and how that compares with what a person said. */
export function tally(rows: CheckRow[]): CheckTally {
  const of = (o: CheckOutcome) => rows.filter((r) => r.outcome === o);
  const labelled = (rs: CheckRow[]) => rs.filter((r) => r.fits);
  return {
    checked: rows.length,
    byOutcome: { match: of("match").length, unknown: of("unknown").length, reject: of("reject").length, dead: of("dead").length },
    labelled: labelled(rows).length,
    matchesLabelled: labelled(of("match")).length,
    matchesRight: of("match").filter((r) => r.fits === "yes").length,
    rejectsLabelled: labelled(of("reject")).length,
    rejectsWrong: of("reject").filter((r) => r.fits === "yes").length,
    unknownsLabelled: labelled(of("unknown")).length,
    unknownsFit: of("unknown").filter((r) => r.fits === "yes").length,
    credits: rows.reduce((s, r) => s + r.credits, 0),
    costUsd: rows.reduce((s, r) => s + Number(r.costUsd), 0),
  };
}
