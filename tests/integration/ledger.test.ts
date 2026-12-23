/**
 * The cost ledger on a real database: reserve before a paid step, settle after. Prices here are invented.
 * No provider is called: the model provider is a stand-in that answers, refuses or hangs up on demand.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { spendLedger } from "@/db/schema";
import { AiSpendLimitError, _setProviderForTests, assertSpendWithinLimit, callStructured } from "@/lib/ai/client";
import type { ModelProvider } from "@/lib/ai/providers/types";
import { maxCostUsd } from "@/lib/ai/usage";
import { BudgetExceededError, budgetState, chargedIsUnknown, markUnresolved, release, reserve, resolve, settle, spendPeriod, usdToMicros, type Reservation } from "@/lib/spend/ledger";
import { runInWorkspace } from "@/lib/workspace";
import { ownerDb, resetEnv, useTempDb } from "../helpers";

const A = "ws-harbour";
const B = "ws-meadow";
const PERIOD = "2026-12";
const ask = (key: string, amount: number, limit: number, over: Partial<Reservation> = {}): Reservation => ({ kind: "ai", unit: "usd_micros", key, amount, limit, period: PERIOD, provider: "test", pricingVersion: "synthetic-1", ...over });
const rows = () => ownerDb().select().from(spendLedger);
const rowOf = async (id: string) => (await ownerDb().select().from(spendLedger).where(eq(spendLedger.id, id)))[0];

describe("the cost ledger", () => {
  beforeEach(async () => {
    resetEnv({});
    await useTempDb();
  });

  it("lets only one of two steps racing for the last of a budget have it", async () => {
    // 100 units left for a step that may need 70: there is room for one, never for two.
    const outcomes = await Promise.allSettled([runInWorkspace(A, () => reserve(ask("race-1", 70, 100))), runInWorkspace(B, () => reserve(ask("race-2", 70, 100)))]);
    expect(outcomes.map((o) => o.status).sort()).toEqual(["fulfilled", "rejected"]);
    const refused = outcomes.find((o) => o.status === "rejected") as PromiseRejectedResult;
    expect(refused.reason).toBeInstanceOf(BudgetExceededError);
    expect(refused.reason).toMatchObject({ used: 70, limit: 100 });
    expect((await rows()).map((r) => [r.status, r.reserved])).toEqual([["reserved", 70]]);
    // Many at once, the same way: twenty steps of 30 against 100 units, and exactly three get through.
    const many = await Promise.allSettled(Array.from({ length: 20 }, (_, i) => runInWorkspace(i % 2 ? A : B, () => reserve(ask(`many-${i}`, 30, 100, { period: "2027-01" })))));
    expect(many.filter((o) => o.status === "fulfilled")).toHaveLength(3);
    expect((await budgetState("ai", "2027-01")).counted).toBe(90);
  });

  it("counts a cost once: a second settlement changes nothing, and a released amount is free again", async () => {
    const id = await runInWorkspace(A, () => reserve(ask("once", 80, 100)));
    expect(await settle(id, 25)).toBe(true);
    expect(await settle(id, 25)).toBe(false);
    expect(await settle(id, 999)).toBe(false);
    expect(await rowOf(id)).toMatchObject({ status: "settled", reserved: 80, settled: 25 });
    expect(await budgetState("ai", PERIOD)).toEqual({ counted: 25, unresolved: 0, open: 0 });
    // What was set aside and not used is free: 75 are left, so 75 fit and 76 would not have.
    await expect(runInWorkspace(A, () => reserve(ask("too-much", 76, 100)))).rejects.toBeInstanceOf(BudgetExceededError);
    const next = await runInWorkspace(A, () => reserve(ask("fits", 75, 100)));
    expect(await release(next, "refused by the provider")).toBe(true);
    expect(await release(next, "again")).toBe(false);
    expect(await settle(next, 10)).toBe(false); // a released step cost nothing, whoever says otherwise later
    expect((await budgetState("ai", PERIOD)).counted).toBe(25);
  });

  it("reserves once for one request, however often it is asked", async () => {
    const first = await runInWorkspace(A, () => reserve(ask("same-request", 40, 100)));
    const again = await runInWorkspace(A, () => reserve(ask("same-request", 40, 100)));
    expect(again).toBe(first);
    expect((await rows()).length).toBe(1);
    expect((await budgetState("ai", PERIOD)).counted).toBe(40);
  });

  it("keeps money that may be gone out of reach until a person decides", async () => {
    const id = await runInWorkspace(A, () => reserve(ask("lost-connection", 60, 100)));
    expect(await markUnresolved(id, "No answer")).toBe(true);
    expect(await budgetState("ai", PERIOD)).toEqual({ counted: 60, unresolved: 60, open: 0 });
    // Still counted: a step of 50 does not fit beside it.
    await expect(runInWorkspace(A, () => reserve(ask("meanwhile", 50, 100)))).rejects.toBeInstanceOf(BudgetExceededError);
    expect(await release(id, "tidy up")).toBe(false); // not freed by routine code
    // The person's decision: it was not charged, and the amount is free; or it was, with what it cost.
    expect(await resolve(id, "not_charged")).toBe(true);
    expect((await budgetState("ai", PERIOD)).counted).toBe(0);
    const other = await runInWorkspace(A, () => reserve(ask("lost-again", 60, 100)));
    await markUnresolved(other, "No answer");
    expect(await resolve(other, { charged: 45 })).toBe(true);
    expect(await rowOf(other)).toMatchObject({ status: "settled", settled: 45 });
  });

  it("counts a monthly budget by the month, an allowance that does not renew over everything, and each kind for itself", async () => {
    await runInWorkspace(A, () => reserve(ask("dec", 90, 100)));
    // A new month: the money is there again.
    await runInWorkspace(A, () => reserve(ask("jan", 90, 100, { period: "2027-01" })));
    // Credits that do not renew: counted over all time.
    const credits = (key: string, amount: number) => ask(key, amount, 10, { kind: "search", unit: "credits", period: null });
    await runInWorkspace(A, () => reserve(credits("c1", 6)));
    await expect(runInWorkspace(B, () => reserve(credits("c2", 6)))).rejects.toBeInstanceOf(BudgetExceededError);
    await runInWorkspace(B, () => reserve(credits("c3", 4)));
    expect((await budgetState("search", null)).counted).toBe(10);
    expect((await budgetState("ai", PERIOD)).counted).toBe(90);
  });

  it("belongs to the workspace it was spent for, and is counted for the product as a whole", async () => {
    await runInWorkspace(A, () => reserve(ask("a", 30, 100)));
    await runInWorkspace(B, () => reserve(ask("b", 30, 100)));
    const { getDb } = await import("@/db/client");
    const seenBy = async (ws: string) => runInWorkspace(ws, async () => (await (await getDb()).select().from(spendLedger)).map((r) => r.requestKey));
    expect(await seenBy(A)).toEqual(["a"]);
    expect(await seenBy(B)).toEqual(["b"]);
    expect((await budgetState("ai", PERIOD)).counted).toBe(60);
    await expect(() => reserve(ask("bad", 1.5, 100))).rejects.toThrow(/whole number/);
  });

  it("tells a refusal, which charged nothing, from an outcome nobody knows", () => {
    expect(chargedIsUnknown(Object.assign(new Error("bad request"), { status: 400 }))).toBe(false);
    expect(chargedIsUnknown(Object.assign(new Error("slow down"), { status: 429 }))).toBe(false);
    expect(chargedIsUnknown(Object.assign(new Error("server error"), { status: 500 }))).toBe(true);
    expect(chargedIsUnknown(new Error("socket hang up"))).toBe(true);
  });
});

describe("an AI call and its cost", () => {
  const schema = z.object({ ok: z.boolean() });
  const usage = { input: 1000, output: 200, cacheRead: 0, cacheWrite: 0 };
  const provider = (call: () => Promise<unknown>): ModelProvider => ({ key: "anthropic", label: "Stand-in", defaults: { investigate: "claude-haiku-5-5", outreach: "claude-haiku-5-5" }, isConfigured: () => true, call }) as unknown as ModelProvider;
  const request = { stage: "check" as const, effort: "low" as const, system: "s".repeat(300), user: "u".repeat(300), schema, maxTokens: 1000 };
  const ledger = async () => (await rows()).map((r) => ({ status: r.status, reserved: r.reserved, settled: r.settled, kind: r.kind, pricingVersion: r.pricingVersion, model: r.model, workspaceId: r.workspaceId }));

  beforeEach(async () => {
    resetEnv({ AI_SPEND_LIMIT_USD: "1" });
    await useTempDb();
  });

  it("sets its worst case aside before the call and settles what it cost after", async () => {
    let during: unknown[] = [];
    _setProviderForTests(
      provider(async () => {
        during = await ledger();
        return { output: { ok: true }, model: "claude-haiku-5-5", stopReason: "end", usage };
      }),
    );
    const res = await runInWorkspace(A, () => callStructured(request));
    const worstCase = usdToMicros(maxCostUsd("claude-haiku-5-5", 600, 1000));
    // While the provider was working, the worst case was already on the books.
    expect(during).toEqual([{ status: "reserved", reserved: worstCase, settled: null, kind: "ai", pricingVersion: "ai-2026-10", model: "claude-haiku-5-5", workspaceId: A }]);
    expect(await ledger()).toEqual([{ status: "settled", reserved: worstCase, settled: usdToMicros(res.usage.costUsd), kind: "ai", pricingVersion: "ai-2026-10", model: "claude-haiku-5-5", workspaceId: A }]);
    expect(usdToMicros(res.usage.costUsd)).toBeLessThanOrEqual(worstCase);
    expect((await budgetState("ai", spendPeriod())).counted).toBe(usdToMicros(res.usage.costUsd));
  });

  it("is not made at all when its worst case does not fit what is left", async () => {
    let called = 0;
    _setProviderForTests(
      provider(async () => {
        called++;
        return { output: { ok: true }, model: "claude-haiku-5-5", stopReason: "end", usage };
      }),
    );
    // A cent of budget, and a call that may need more.
    resetEnv({ AI_SPEND_LIMIT_USD: "0.0001" });
    await expect(runInWorkspace(A, () => callStructured({ ...request, maxTokens: 16000 }))).rejects.toBeInstanceOf(AiSpendLimitError);
    expect(called).toBe(0);
    expect(await ledger()).toEqual([]);
  });

  it("frees the amount when the provider refused, and keeps it when nobody knows", async () => {
    _setProviderForTests(
      provider(async () => {
        throw Object.assign(new Error("invalid request"), { status: 400 });
      }),
    );
    await expect(runInWorkspace(A, () => callStructured(request))).rejects.toThrow(/invalid request/);
    expect((await ledger()).map((r) => r.status)).toEqual(["released"]);
    _setProviderForTests(
      provider(async () => {
        throw new Error("socket hang up");
      }),
    );
    await expect(runInWorkspace(A, () => callStructured(request))).rejects.toThrow(/socket hang up/);
    expect((await ledger()).map((r) => r.status).sort()).toEqual(["released", "unresolved"]);
    const state = await budgetState("ai", spendPeriod());
    expect(state.unresolved).toBeGreaterThan(0);
    expect(state.counted).toBe(state.unresolved);
  });

  it("settles what a call cost even when its answer is of no use", async () => {
    _setProviderForTests(provider(async () => ({ output: null, model: "claude-haiku-5-5", stopReason: "refusal", usage })));
    await expect(runInWorkspace(A, () => callStructured(request))).rejects.toThrow(/declined/);
    expect((await ledger()).map((r) => r.status)).toEqual(["settled"]);
  });

  it("says the month is used up from the same books", async () => {
    await assertSpendWithinLimit();
    await runInWorkspace(A, () => reserve({ kind: "ai", unit: "usd_micros", key: "all-of-it", amount: usdToMicros(1), limit: usdToMicros(1), period: spendPeriod(), provider: "test", pricingVersion: "synthetic-1" }));
    await expect(assertSpendWithinLimit()).rejects.toBeInstanceOf(AiSpendLimitError);
  });
});
