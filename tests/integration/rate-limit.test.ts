/**
 * Rate limits are counted in the database: they hold across processes, and many requests at once cannot
 * all slip under the limit. What is limited is never stored in a readable form.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { ownerDb, resetEnv, useTempDb } from "../helpers";
import { rateLimits } from "@/db/schema";
import { authPool } from "@/lib/auth/db";
import { forgetTries, tooMany, SIGN_IN_LIMITS } from "@/lib/auth/limits";
import { ACTION_LIMITS, consume, consumeWith, limitKey, tooOften } from "@/lib/rate-limit";

describe("rate limits", () => {
  beforeEach(async () => {
    resetEnv({});
    await useTempDb();
  });

  it("lets exactly as many through as the rule allows when they all arrive at once", async () => {
    const key = limitKey("test.burst", "someone");
    const answers = await Promise.all(Array.from({ length: 25 }, () => consume(key, { window: 60, max: 5 })));
    expect(answers.filter((a) => a.allowed)).toHaveLength(5);
    const refused = answers.find((a) => !a.allowed)!;
    expect(refused.retryAfter).toBeGreaterThan(0);
    expect(refused.retryAfter).toBeLessThanOrEqual(60);
    // The stored count stops just past the limit: a flood does not make the number grow without end.
    expect((await ownerDb().select().from(rateLimits))[0].count).toBe(6);
  });

  it("opens again when the window has passed, and keeps two subjects apart", async () => {
    const [a, b] = [limitKey("test.window", "a"), limitKey("test.window", "b")];
    const rule = { window: 60, max: 2 };
    expect([await consume(a, rule), await consume(a, rule), await consume(a, rule)].map((x) => x.allowed)).toEqual([true, true, false]);
    expect((await consume(b, rule)).allowed).toBe(true);
    await ownerDb().execute(sql`update rate_limits set window_start = now() - interval '61 seconds' where key = ${a}`);
    expect((await consume(a, rule)).allowed).toBe(true);
    expect((await ownerDb().select().from(rateLimits)).find((r) => r.key === a)!.count).toBe(1);
  });

  it("is one count for every process: the sign-in's connection and the application's see the same number", async () => {
    const key = limitKey("test.shared", "someone");
    const rule = { window: 60, max: 3 };
    const viaSignIn = (text: string, params: unknown[]) => authPool().query(text, params);
    expect((await consume(key, rule)).allowed).toBe(true);
    expect((await consumeWith(viaSignIn, key, rule)).allowed).toBe(true);
    expect((await consume(key, rule)).allowed).toBe(true);
    expect((await consumeWith(viaSignIn, key, rule)).allowed).toBe(false);
  });

  it("stores neither the address nor the account it counts", async () => {
    await tooMany("login", "nell@harbour.example");
    await tooOften("user-123", "export");
    const keys = (await ownerDb().select().from(rateLimits)).map((r) => r.key);
    expect(keys.map((k) => k.split(":")[0]).sort()).toEqual(["action.export", "auth.login"]);
    expect(keys.join(" ")).not.toMatch(/nell|harbour|user-123/);
  });

  it("stops sign-in tries at the limit, and a sign-in that worked clears them", async () => {
    const tries = [];
    for (let i = 0; i < SIGN_IN_LIMITS.login.max + 1; i++) tries.push(await tooMany("login", "nell@harbour.example"));
    expect(tries.filter(Boolean)).toHaveLength(1);
    expect(tries.at(-1)).toBe(true);
    expect(await tooMany("login", "someone-else@harbour.example")).toBe(false);
    await forgetTries("login", "nell@harbour.example");
    expect(await tooMany("login", "nell@harbour.example")).toBe(false);
  });

  it("tells a person in plain words when an action is done too often", async () => {
    for (let i = 0; i < ACTION_LIMITS.testEmail.max; i++) expect(await tooOften("user-1", "testEmail")).toBeNull();
    expect(await tooOften("user-1", "testEmail")).toMatch(/too often.*Try again in \d+ minutes\./);
    expect(await tooOften("user-2", "testEmail")).toBeNull();
  });
});
