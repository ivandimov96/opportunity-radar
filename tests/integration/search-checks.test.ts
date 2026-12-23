/**
 * Checked businesses (table `candidate_checks`): they are listed in the order they were found, a person's
 * judgement is kept and can be taken back, and the tally compares the check with the person.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { useTempDb } from "../helpers";
import { getDb } from "@/db/client";
import { candidateChecks, type CheckAnswer } from "@/db/schema";
import { newId } from "@/lib/ids";
import { labelCheck, listChecks, tally } from "@/lib/search-checks";
import "@/lib/workspace";

beforeEach(async () => {
  await useTempDb();
});

const answer = (over: Partial<CheckAnswer> = {}): CheckAnswer => ({ id: "makes", text: "Makes blinds in its own workshop.", weight: "must", want: "yes", answer: "yes", quote: "made in our own workshop", ...over });

async function add(over: Partial<typeof candidateChecks.$inferInsert> = {}) {
  const db = await getDb();
  const id = newId();
  await db.insert(candidateChecks).values({ id, batch: "t", profileKey: "blinds", seller: "Sells fabric to blind makers.", source: "maps", foundBy: "blinds in Harbour", position: 1, name: "Alder Shade Co.", domain: `${id}.example`, url: `https://${id}.example/`, alive: true, outcome: "match", why: "Every must is shown", what: "A maker of blinds.", answers: [answer()], credits: 1, costUsd: 0.0003, ...over });
  return id;
}

describe("checked businesses", () => {
  it("are listed by seller, source and position", async () => {
    await add({ source: "web", position: 1, domain: "c.example" });
    await add({ source: "maps", position: 2, domain: "b.example" });
    await add({ source: "maps", position: 1, domain: "a.example" });
    expect((await listChecks()).map((r) => r.domain)).toEqual(["a.example", "b.example", "c.example"]);
  });

  it("keep a person's judgement, and give it back when asked", async () => {
    const id = await add();
    expect(await labelCheck(id, "fits", "yes")).toBe(true);
    expect(await labelCheck(id, "isAlive", "no")).toBe(true);
    let row = (await listChecks())[0];
    expect([row.fits, row.isAlive]).toEqual(["yes", "no"]);
    expect(row.labelledAt).toBeTruthy();
    await labelCheck(id, "fits", null);
    row = (await listChecks())[0];
    expect(row.fits).toBeNull();
    expect(await labelCheck("no-such-row", "fits", "yes")).toBe(false);
  });

  it("are compared with the person's judgement in the tally", async () => {
    await add({ outcome: "match", domain: "m1.example", fits: "yes" });
    await add({ outcome: "match", domain: "m2.example", fits: "no" });
    await add({ outcome: "match", domain: "m3.example" });
    await add({ outcome: "reject", domain: "r1.example", fits: "yes" });
    await add({ outcome: "unknown", domain: "u1.example", fits: "yes" });
    await add({ outcome: "dead", domain: "d1.example", alive: false, credits: 0 });
    const t = tally(await listChecks());
    expect(t.checked).toBe(6);
    expect(t.byOutcome).toEqual({ match: 3, unknown: 1, reject: 1, dead: 1 });
    expect([t.matchesLabelled, t.matchesRight]).toEqual([2, 1]);
    expect([t.rejectsLabelled, t.rejectsWrong]).toEqual([1, 1]);
    expect([t.unknownsLabelled, t.unknownsFit]).toEqual([1, 1]);
    expect(t.credits).toBe(5);
  });
});
