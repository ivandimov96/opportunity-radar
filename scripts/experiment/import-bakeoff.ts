/**
 * Brings the results of the search experiment (scripts/experiment/search-bakeoff.ts) into the product's table
 * `candidate_checks`, where the page /searches/check shows them for judging. Costs nothing: it reads the file
 * the experiment wrote and calls no outside service. Running it again adds nothing twice and keeps every
 * judgement already made.
 *
 *   pnpm exec tsx --env-file=.env.development.local scripts/experiment/import-bakeoff.ts
 */
import { readFileSync } from "node:fs";
import { getDb } from "@/db/client";
import { candidateChecks, type CheckAnswer } from "@/db/schema";
import { newId } from "@/lib/ids";
import { actAsWorkspace } from "@/lib/script-workspace";

actAsWorkspace();

const FILE = "data/private/experiments/search-bakeoff-2026-12-23.json";
const BATCH = "experiment-2026-12-23";

interface Criterion { id: string; text: string; weight: "must" | "should"; want: "yes" | "no" }
interface Stored {
  profiles: { key: string; seller: string; criteria: Criterion[] }[];
  results: { profile: string; arm: "maps" | "web"; domain: string; url: string; name: string | null; position: number; foundBy: string; alive: boolean; aliveReason: string | null; outcome: string; why: string; what: string | null; answers: { id: string; answer: "yes" | "no" | "unknown"; quote: string | null; quoteMissing?: boolean }[]; credits: number; costUsd: number }[];
}

const data = JSON.parse(readFileSync(FILE, "utf8")) as Stored;
const db = await getDb();
let added = 0;
for (const r of data.results) {
  const profile = data.profiles.find((p) => p.key === r.profile)!;
  const answers: CheckAnswer[] = r.answers.map((a) => {
    const c = profile.criteria.find((k) => k.id === a.id)!;
    // A quote the page does not hold is not kept as if it were the page's words.
    return { id: a.id, text: c.text, weight: c.weight, want: c.want, answer: a.answer, quote: a.quoteMissing ? null : a.quote || null, ...(a.quoteMissing ? { quoteMissing: true } : {}) };
  });
  const rows = await db
    .insert(candidateChecks)
    .values({ id: newId(), batch: BATCH, profileKey: r.profile, seller: profile.seller, source: r.arm, foundBy: r.foundBy, position: r.position, name: r.name, domain: r.domain, url: r.url, alive: r.alive, aliveReason: r.aliveReason, outcome: r.outcome, why: r.why, what: r.what, answers, credits: r.credits, costUsd: r.costUsd })
    .onConflictDoNothing()
    .returning({ id: candidateChecks.id });
  added += rows.length;
}
console.log(`${added} added, ${data.results.length - added} already there`);
process.exit(0);
