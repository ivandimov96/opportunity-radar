/**
 * The cost ledger: reserve before a paid step, settle after (decision D78).
 *
 * A paid step asks for the most it can cost. That amount is set aside against the budget in one
 * transaction under a lock, so two steps racing for the last of a budget cannot both get it. When the step
 * ends, the reservation becomes what it really cost. When nobody can tell whether it was charged (the
 * connection broke after the request went out), the reservation stays counted as "unresolved" until a person
 * decides: money that may be gone is never handed out again, and the step is not blindly tried again.
 *
 * Budgets belong to the product (one wallet pays for every workspace), so the counting runs in the system
 * scope. Each row still belongs to the workspace it was spent for.
 */
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { firstRow, getDb, inTransaction } from "@/db/client";
import { runAsSystem } from "@/db/scope";
import { spendLedger } from "@/db/schema";
import { newId, nowIso } from "@/lib/ids";
import { workspaceId } from "@/lib/workspace";

export type SpendKind = "ai" | "search" | "crawl";
export type SpendUnit = "usd_micros" | "credits";
/** What counts against a budget: money spent, money set aside, and money nobody can account for yet. */
const COUNTED = ["reserved", "settled", "unresolved"];

export class BudgetExceededError extends Error {
  constructor(
    message: string,
    readonly used: number,
    readonly limit: number,
  ) {
    super(message);
  }
}

export const spendPeriod = (d = new Date()) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
export const usdToMicros = (usd: number) => Math.ceil(usd * 1_000_000);
export const microsToUsd = (micros: number) => micros / 1_000_000;

export interface Reservation {
  kind: SpendKind;
  unit: SpendUnit;
  /** The identity of this request. Asking twice under one key reserves once. */
  key: string;
  /** The most the step can cost, in whole units. */
  amount: number;
  /** The budget, in the same units, counted over `period` (null: over everything, for an allowance that does not renew). */
  limit: number;
  period: string | null;
  provider: string;
  model?: string | null;
  pricingVersion: string;
  runId?: string | null;
}

/** What is counted against a budget right now. */
async function countedHere(tx: Parameters<Parameters<typeof inTransaction>[0]>[0], kind: SpendKind, period: string | null): Promise<number> {
  const row = await tx
    .select({ n: sql<number>`coalesce(sum(case when ${spendLedger.status} = 'settled' then ${spendLedger.settled} else ${spendLedger.reserved} end), 0)` })
    .from(spendLedger)
    .where(and(eq(spendLedger.kind, kind), inArray(spendLedger.status, COUNTED), period === null ? isNull(spendLedger.period) : eq(spendLedger.period, period)))
    .then(firstRow);
  return Number(row?.n ?? 0);
}

/**
 * Sets `amount` aside, or refuses. Returns the id to settle with. Everything happens in one transaction
 * behind a lock per kind of budget: the sum that is read is the sum the decision is made on.
 */
export async function reserve(r: Reservation): Promise<string> {
  if (!Number.isInteger(r.amount) || r.amount < 0) throw new Error("reserve: the amount is a whole number of units, zero or more");
  const ws = await workspaceId();
  return runAsSystem(() =>
    inTransaction(async (tx) => {
      // One reservation at a time per budget, across every process: held until this transaction ends.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`spend:${r.kind}:${r.period ?? "all"}`}))`);
      const again = await tx.select({ id: spendLedger.id }).from(spendLedger).where(eq(spendLedger.requestKey, r.key)).then(firstRow);
      if (again) return again.id;
      const used = await countedHere(tx, r.kind, r.period);
      if (used + r.amount > r.limit) throw new BudgetExceededError(`The budget for ${r.kind} would be exceeded: ${used} of ${r.limit} ${r.unit} are spent or set aside, and this step may need ${r.amount}.`, used, r.limit);
      const id = newId();
      await tx.insert(spendLedger).values({ id, workspaceId: ws, requestKey: r.key, kind: r.kind, unit: r.unit, period: r.period, provider: r.provider, model: r.model ?? null, pricingVersion: r.pricingVersion, runId: r.runId ?? null, reserved: r.amount });
      return id;
    }),
  );
}

/** The step is over and its cost is known. Returns false when the row was settled or released before: a cost is counted once. */
export async function settle(id: string, actual: number, note?: string): Promise<boolean> {
  return runAsSystem(async () => {
    const db = await getDb();
    const rows = await db
      .update(spendLedger)
      .set({ status: "settled", settled: Math.max(0, Math.ceil(actual)), settledAt: nowIso(), note: note ?? null })
      .where(and(eq(spendLedger.id, id), inArray(spendLedger.status, ["reserved", "unresolved"])))
      .returning({ id: spendLedger.id });
    return rows.length > 0;
  });
}

/** The step was refused before anything could be charged: the amount is free again. */
export async function release(id: string, note: string): Promise<boolean> {
  return runAsSystem(async () => {
    const db = await getDb();
    const rows = await db.update(spendLedger).set({ status: "released", settledAt: nowIso(), note: note.slice(0, 300) }).where(and(eq(spendLedger.id, id), eq(spendLedger.status, "reserved"))).returning({ id: spendLedger.id });
    return rows.length > 0;
  });
}

/** Nobody knows whether the step was charged. The amount stays counted until a person settles or releases it. */
export async function markUnresolved(id: string, note: string): Promise<boolean> {
  return runAsSystem(async () => {
    const db = await getDb();
    const rows = await db.update(spendLedger).set({ status: "unresolved", note: note.slice(0, 300) }).where(and(eq(spendLedger.id, id), eq(spendLedger.status, "reserved"))).returning({ id: spendLedger.id });
    return rows.length > 0;
  });
}

/** A person's decision on an unresolved row: it was charged (with what), or it was not. */
export async function resolve(id: string, outcome: { charged: number } | "not_charged"): Promise<boolean> {
  if (outcome !== "not_charged") return settle(id, outcome.charged, "Decided by the operator: it was charged");
  return runAsSystem(async () => {
    const db = await getDb();
    const rows = await db.update(spendLedger).set({ status: "released", settledAt: nowIso(), note: "Decided by the operator: it was not charged" }).where(and(eq(spendLedger.id, id), eq(spendLedger.status, "unresolved"))).returning({ id: spendLedger.id });
    return rows.length > 0;
  });
}

/** What a budget stands at: for the checks made before queueing work, and for the System page. */
export async function budgetState(kind: SpendKind, period: string | null): Promise<{ counted: number; unresolved: number; open: number }> {
  return runAsSystem(async () => {
    const db = await getDb();
    const rows = await db
      .select({ status: spendLedger.status, n: sql<number>`coalesce(sum(case when ${spendLedger.status} = 'settled' then ${spendLedger.settled} else ${spendLedger.reserved} end), 0)` })
      .from(spendLedger)
      .where(and(eq(spendLedger.kind, kind), inArray(spendLedger.status, COUNTED), period === null ? isNull(spendLedger.period) : eq(spendLedger.period, period)))
      .groupBy(spendLedger.status);
    const of = (s: string) => Number(rows.find((r) => r.status === s)?.n ?? 0);
    return { counted: of("settled") + of("reserved") + of("unresolved"), unresolved: of("unresolved"), open: of("reserved") };
  });
}

/**
 * Whether a failed request can have been charged. A provider that answered "no" (a 4xx: bad request, wrong
 * key, too many requests) charged nothing. Anything else (no answer, a broken connection, a server error after
 * the request went out) is not known.
 */
export function chargedIsUnknown(err: unknown): boolean {
  const status = Number((err as { status?: unknown; statusCode?: unknown } | null)?.status ?? (err as { statusCode?: unknown } | null)?.statusCode);
  return !(Number.isFinite(status) && status >= 400 && status < 500);
}

/** Costs nobody can account for yet, oldest first: what the operator is asked to decide on the System page. */
export async function listUnresolved(limit = 50) {
  return runAsSystem(async () => {
    const db = await getDb();
    return db.select().from(spendLedger).where(eq(spendLedger.status, "unresolved")).orderBy(spendLedger.createdAt).limit(limit);
  });
}
