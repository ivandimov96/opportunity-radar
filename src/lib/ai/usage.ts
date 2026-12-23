import { gte, sql } from "drizzle-orm";
import { getDb, firstRow } from "@/db/client";
import { aiUsage } from "@/db/schema";
import { newId } from "@/lib/ids";
import { workspaceId } from "@/lib/workspace";

/** USD per million tokens. Source: Anthropic pricing as cached in the claude-api skill (2026-10). */
const PRICING: Record<string, { input: number; output: number; cacheRead: number; cacheWrite: number }> = {
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  "claude-opus-5": { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2.5 },
  "claude-sonnet-5": { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2.5 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
  "claude-fable-5-1": { input: 10, output: 50, cacheRead: 0.25, cacheWrite: 12.5 },
  // OpenAI list prices (USD per million tokens) as published 2026-10; cached input billed at the cacheRead rate.
  "gpt-5": { input: 1.25, output: 10, cacheRead: 0.125, cacheWrite: 0 },
  "gpt-5-mini": { input: 0.25, output: 2, cacheRead: 0.025, cacheWrite: 0 },
  "gpt-5-nano": { input: 0.05, output: 0.4, cacheRead: 0.005, cacheWrite: 0 },
};

/** Which list the prices above are: stored with every amount worked out from them. */
export const AI_PRICING_VERSION = "ai-2026-10";

/**
 * The most a call can cost: every character of the request priced as input at the dearest input rate (a
 * token is never shorter than about three characters of ordinary text, and a first write to the cache costs
 * more than plain input), plus the whole output allowance.
 */
/** Is this model on the price list? An unknown model is priced at the dearest known rate for a ceiling, and a preview says it does not know. */
export const priceKnown = (model: string): boolean => Boolean(PRICING[model.replace(/^[a-z]+:/, "")]);

export function maxCostUsd(model: string, requestChars: number, maxOutputTokens: number): number {
  const p = PRICING[model.replace(/^[a-z]+:/, "")] ?? { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 };
  return (Math.ceil(requestChars / 3) * Math.max(p.input, p.cacheWrite) + maxOutputTokens * p.output) / 1_000_000;
}

export function estimateCostUsd(model: string, u: { input: number; output: number; cacheRead: number; cacheWrite: number }) {
  const p = PRICING[model.replace(/^[a-z]+:/, "")] ?? { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 };
  return (u.input * p.input + u.output * p.output + u.cacheRead * p.cacheRead + u.cacheWrite * p.cacheWrite) / 1_000_000;
}

export async function recordUsage(args: { stage: string; model: string; provider?: string; businessId?: string | null; input: number; output: number; cacheRead: number; cacheWrite: number }) {
  const cost = estimateCostUsd(args.model, args);
  const db = await getDb();
  await db
    .insert(aiUsage)
    // Who the call was made for. Budgets are still counted over every workspace together.
    .values({ id: newId(), workspaceId: await workspaceId(), stage: args.stage, model: args.provider ? `${args.provider}:${args.model}` : args.model, businessId: args.businessId ?? null, inputTokens: args.input, outputTokens: args.output, cacheReadTokens: args.cacheRead, cacheWriteTokens: args.cacheWrite, estimatedCostUsd: cost });
  return cost;
}

export async function totalSpendUsd(): Promise<number> {
  const db = await getDb();
  const row = await db.select({ total: sql<number>`coalesce(sum(${aiUsage.estimatedCostUsd}), 0)` }).from(aiUsage).then(firstRow);
  return row?.total ?? 0;
}

/** Start of the current calendar month (UTC), the period budgets are counted over. */
export function monthStartIso(d = new Date()): string {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString();
}

export async function monthSpendUsd(): Promise<number> {
  const db = await getDb();
  const row = await db.select({ total: sql<number>`coalesce(sum(${aiUsage.estimatedCostUsd}), 0)` }).from(aiUsage).where(gte(aiUsage.createdAt, monthStartIso())).then(firstRow);
  return row?.total ?? 0;
}

export async function usageSummary() {
  const db = await getDb();
  const byStage = await db
    .select({ stage: aiUsage.stage, calls: sql<number>`count(*)`, cost: sql<number>`sum(${aiUsage.estimatedCostUsd})`, input: sql<number>`sum(${aiUsage.inputTokens})`, output: sql<number>`sum(${aiUsage.outputTokens})` })
    .from(aiUsage)
    .groupBy(aiUsage.stage);
  return { total: await totalSpendUsd(), month: await monthSpendUsd(), byStage };
}
