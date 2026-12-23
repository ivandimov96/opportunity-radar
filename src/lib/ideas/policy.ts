/**
 * The rules that decide what happens to an idea, in code. The model proposes; these rules dispose.
 *
 * Nothing here is a model's opinion of itself: evidence and timing are counted from the quotes, fit is
 * checked against the seller's own words, specificity against the business's own words, and the example's
 * arithmetic is done again in minor units. A score never overrides a gate.
 *
 * Every number below is a hypothesis of the pilot (docs/REDESIGN.md): change them here, bump the version,
 * and the tests of tests/unit/idea-policy.test.ts say what moved.
 */
import { similarity } from "@/lib/outreach/validate";
import type { IdeaOutputT } from "./schema";
import { EXAMPLE_KINDS, type Assessment, type IdeaData, type IdeaExample, type Rubric, type RubricScore } from "./types";

export const IDEA_POLICY_VERSION = "idea-policy-1";

export const POLICY = {
  /** What an idea needs in each dimension to be shown for review. */
  review: { fit: 2, evidence: 2, specificity: 2, usefulness: 2, timing: 1 } as Record<keyof Rubric, RubricScore>,
  /** Independent quotes an idea must rest on (the documented floor of two verified pieces). */
  minIndependentEvidence: 2,
  /** Words of the business's own that must shape the example. */
  minGroundedInputs: 2,
  /** The seller's words an idea names must be at least this long to count as naming a capability. */
  minCapabilityWords: 4,
  /** An example this close to another business's is the same idea with a different name on it. */
  nearCopy: 0.7,
  /** Two ideas this close are one idea said twice. */
  sameIdea: 0.5,
  /** A dated event further ahead than this is not a reason to write now. */
  datedWithinDays: 180,
  maxExampleLines: 6,
  maxLineChars: 160,
} as const;

export interface EvidenceRef {
  ref: string;
  evidenceId: string | null;
  quote: string;
  sourceUrl: string | null;
}

const norm = (s: string) => s.toLowerCase().replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/[^\p{L}\p{N}%$'"]+/gu, " ").trim();
const words = (s: string) => norm(s).split(" ").filter(Boolean);

/** A need nobody stated: something missing, something lost, someone struggling. Never a ground for an idea, even as a question. */
const INVENTED_NEED = /\b(?:no (?:visible|online|obvious|apparent|clear|way to|option)\b|(?:does not|doesn[’']t|do not|don[’']t) (?:offer|have|provide|show|list|use|accept)\b|lacks?\b|(?:is|are) missing\b|without (?:a|an|any) \b|(?:los(?:e|es|ing)|miss(?:es|ing)? out|leav(?:e|es|ing) money)\b|struggl\w*|frustrat\w*|pain ?points?|wast(?:e|es|ing) (?:time|hours|money)|probably|must be (?:hard|difficult|slow)|can[’']t keep up)\b/i;
const URGENCY = /\b(?:recently|right now|just (?:launched|opened|started)|growing fast|expanding|ready to buy|in the market for|urgent(?:ly)?)\b/i;

/** Quotes that are the same sentence, or one inside the other, are one piece of evidence. */
export function independentQuotes(refs: EvidenceRef[]): EvidenceRef[] {
  const out: EvidenceRef[] = [];
  for (const r of refs) {
    const q = norm(r.quote);
    if (!q) continue;
    if (out.some((o) => { const p = norm(o.quote); return p === q || p.includes(q) || q.includes(p); })) continue;
    out.push(r);
  }
  return out;
}

/** The seller's own words name this capability: the quote is in them, word for word, and is long enough to mean something. */
export function capabilityIsSellers(quote: string, sellerText: string): boolean {
  const q = norm(quote);
  return words(quote).length >= POLICY.minCapabilityWords && norm(sellerText).includes(q);
}

/** Plain lines only: no markup, no link, nothing a page could run. */
export function safeLines(lines: string[]): string[] {
  return lines
    .map((l) => String(l).replace(/[\u0000-\u001f]+/g, " ").trim())
    .filter((l) => l && !/[<>]|https?:\/\/|www\.|javascript:|\bon\w+=/i.test(l))
    .map((l) => l.slice(0, POLICY.maxLineChars))
    .slice(0, POLICY.maxExampleLines);
}

/**
 * "With your 60% split, a $50 seat would put $30 in the teacher's column": when a line multiplies a
 * percentage and an amount and names the result, the result must be right. Done in minor units (cents),
 * never in floating point. Returns the first wrong sum, or null.
 */
export function wrongArithmetic(lines: string[]): string | null {
  for (const line of lines) {
    const pct = /(\d{1,3}(?:\.\d+)?)\s?%/.exec(line);
    const amounts = [...line.matchAll(/[$€£]\s?(\d{1,7}(?:[.,]\d{1,2})?)/g)].map((m) => m[1].replace(",", "."));
    if (!pct || amounts.length < 2) continue;
    const cents = (a: string) => { const [whole, frac = ""] = a.split("."); return BigInt(whole) * 100n + BigInt((frac + "00").slice(0, 2)); };
    // Percent in hundredths, so 12.5% is exact.
    const [pw, pf = ""] = pct[1].split(".");
    const pctHundredths = BigInt(pw) * 100n + BigInt((pf + "00").slice(0, 2));
    const base = cents(amounts[0]);
    const expected = (base * pctHundredths + 5000n) / 10000n;
    const rest = base - expected;
    const stated = amounts.slice(1).map(cents);
    if (!stated.some((s) => s === expected || s === rest)) return `${pct[1]}% of ${amounts[0]} is ${(Number(expected) / 100).toFixed(2)}, and the line says ${amounts.slice(1).join(" and ")}`;
  }
  return null;
}

export interface EvaluateInput {
  idea: IdeaOutputT;
  /** Everything verified about this business in this research, by the ref the model cites it with. */
  evidence: Map<string, EvidenceRef>;
  /** The pinned offer in the seller's own words (offer, result, proof, first step). */
  sellerText: string;
  now: Date;
  /** Example text of ideas already kept for OTHER businesses of this workspace and offer. */
  peerExamples: string[];
}

const clamp = (n: unknown): RubricScore => (Number(n) >= 2 ? 2 : Number(n) >= 1 ? 1 : 0);

/** One idea through the gates. Always returns the idea as it is kept, with the codes that say why it stands where it stands. */
export function evaluateIdea(input: EvaluateInput): IdeaData {
  const { idea, evidence, sellerText, now } = input;
  const codes: string[] = [];
  const resolve = (refs: string[]) => [...new Set(refs.map((r) => r.trim().toLowerCase()))].map((r) => evidence.get(r)).filter((r): r is EvidenceRef => Boolean(r && r.evidenceId));
  const cited = resolve(idea.evidence_refs ?? []);
  const independent = independentQuotes(cited);
  if ((idea.evidence_refs ?? []).length > cited.length) codes.push("unknown_citation");

  // Evidence: counted, not judged.
  const evidenceScore: RubricScore = independent.length >= POLICY.minIndependentEvidence ? 2 : independent.length === 1 ? 1 : 0;
  if (evidenceScore === 0) codes.push("no_evidence");
  if (evidenceScore === 1) codes.push("single_fact");

  // Fit: the seller said they do this, in these words.
  const sellers = capabilityIsSellers(idea.capability_quote ?? "", sellerText);
  const fit: RubricScore = sellers ? clamp(idea.judgement?.fit?.score) : 0;
  if (!sellers) codes.push("outside_offer");

  // A need nobody stated is not an idea.
  const said = [idea.observation, idea.relevance, idea.possible_use, idea.title].join(" ");
  const quotes = cited.map((c) => c.quote).join(" ");
  if (INVENTED_NEED.test(said) && !INVENTED_NEED.test(quotes)) codes.push("invented_need");
  if (URGENCY.test(said) && !URGENCY.test(quotes)) codes.push("invented_urgency");

  // The example: plain lines, built from the business's own words, sums right.
  const lines = safeLines(idea.example?.lines ?? []);
  if (!lines.length) codes.push("no_example");
  const quoteText = norm(quotes);
  const exampleText = norm(lines.join(" "));
  // The inputs are the business's own words (they are in its quotes), and the example or the proposal is built
  // on at least one of them by name: "room, width, photo" from the page, "Kitchen • 36 in • photo" in the example.
  const grounded = [...new Set((idea.example?.inputs ?? []).map((i) => norm(i)).filter(Boolean))].filter((i) => quoteText.includes(i));
  const shown = grounded.filter((i) => exampleText.includes(i) || norm(idea.possible_use ?? "").includes(i));
  const wrongSum = wrongArithmetic(lines);
  if (wrongSum) codes.push("wrong_arithmetic");
  // The same example as another business's is the same idea with a different name on it, unless this business's
  // own words carry it too (two installers that both ask for a room, a width and a photo may get the same form).
  const copied = grounded.length < POLICY.minGroundedInputs && input.peerExamples.some((p) => similarity(p, lines.join(" ")) >= POLICY.nearCopy);
  if (copied) codes.push("near_copy");
  let specificity: RubricScore = grounded.length >= POLICY.minGroundedInputs && shown.length >= 1 ? 2 : grounded.length >= 1 ? 1 : 0;
  if (copied) specificity = 0;
  if (specificity === 0 && !copied) codes.push("name_swap");
  if (specificity === 1) codes.push("industry_level");
  // A value in the example that the quotes do not hold is a sample, whatever the model said.
  const hasSampleValues = Boolean(idea.example?.has_sample_values) || (lines.join(" ").match(/\d+(?:[.,]\d+)?/g) ?? []).some((n) => !quotes.includes(n));
  const example: IdeaExample = { kind: (EXAMPLE_KINDS as readonly string[]).includes(idea.example?.kind) ? idea.example.kind : "paragraph", lines, inputs: grounded, hasSampleValues };

  // Usefulness: the model's view, capped by what is actually there.
  const nextStep = (idea.possible_next_step ?? "").trim();
  let usefulness = clamp(idea.judgement?.usefulness?.score);
  if (lines.length < 2 || !nextStep) usefulness = Math.min(usefulness, 1) as RubricScore;
  if (!lines.length) usefulness = 0;
  if (usefulness < 2) codes.push("thin_example");

  // Timing: a date is a reason only when a quote states it and it is still ahead. A reason that does not hold
  // is not quietly turned into "any time": the idea goes with it.
  let timing: RubricScore = 1;
  let eventDate: string | null = null;
  const kind = idea.timing?.kind ?? "evergreen";
  if (kind === "dated") {
    const at = Date.parse(`${(idea.timing.event_date ?? "").trim()}T00:00:00Z`);
    const source = resolve([idea.timing.ref ?? ""])[0];
    const year = Number.isFinite(at) ? String(new Date(at).getUTCFullYear()) : "";
    if (!Number.isFinite(at) || !source || !source.quote.includes(year)) {
      timing = 0;
      codes.push("timing_unsupported");
    } else if (at < Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())) {
      timing = 0;
      codes.push("stale_event");
    } else if (at - now.getTime() > POLICY.datedWithinDays * 86_400_000) {
      timing = 1;
      eventDate = new Date(at).toISOString().slice(0, 10);
    } else {
      timing = 2;
      eventDate = new Date(at).toISOString().slice(0, 10);
    }
  } else if (kind === "observed_change") {
    // Needs two comparable versions of a page; one reading of a page shows no change.
    timing = 0;
    codes.push("timing_unsupported");
  }

  // What speaks against it.
  const contrary = resolve(idea.contrary?.refs ?? []);
  const defeated = Boolean(idea.contrary?.defeats);
  if (defeated && contrary.length) codes.push("already_offered");
  else if (defeated) codes.push("conflicted");

  const rubric: Rubric = {
    fit: { score: fit, reason: sellers ? (idea.judgement?.fit?.reason ?? "").slice(0, 200) : "The seller's own description does not say this." },
    evidence: { score: evidenceScore, reason: `${independent.length} independent quote${independent.length === 1 ? "" : "s"} from the business's pages.` },
    specificity: { score: specificity, reason: copied ? "The same example already stands for another business." : grounded.length ? `Built from their own words: ${grounded.join(", ")}.` : "Nothing of the business's own shapes the example." },
    usefulness: { score: usefulness, reason: (idea.judgement?.usefulness?.reason ?? "").slice(0, 200) },
    timing: { score: timing, reason: timing === 2 ? `A page states ${eventDate}.` : timing === 0 ? "The reason for now does not hold." : "Nothing dated: true whenever it is read." },
  };
  const blocking = ["no_evidence", "outside_offer", "invented_need", "invented_urgency", "no_example", "wrong_arithmetic", "near_copy", "name_swap", "timing_unsupported", "stale_event", "already_offered", "conflicted"];
  const meets = (Object.keys(POLICY.review) as (keyof Rubric)[]).every((d) => rubric[d].score >= POLICY.review[d]);
  const eligible = meets && !codes.some((c) => blocking.includes(c));

  return {
    evidenceIds: independent.map((c) => c.evidenceId!),
    evidenceRefs: independent.map((c) => c.ref),
    capability: (idea.capability_quote ?? "").trim().slice(0, 300),
    observation: (idea.observation ?? "").trim().slice(0, 400),
    relevance: (idea.relevance ?? "").trim().slice(0, 400),
    possibleUse: (idea.possible_use ?? "").trim().slice(0, 400),
    example,
    possibleNextStep: nextStep.slice(0, 200),
    unknowns: (idea.unknowns ?? []).map((u) => u.trim().slice(0, 200)).filter(Boolean).slice(0, 4),
    contraryEvidenceIds: contrary.map((c) => c.evidenceId!),
    contraryNote: (idea.contrary?.note ?? "").trim().slice(0, 300) || null,
    timing: { kind, eventDate },
    contactRole: /\b[A-Z][a-z]+ [A-Z][a-z]+\b/.test(idea.contact_role ?? "") ? null : (idea.contact_role ?? "").trim().slice(0, 120) || null,
    rubric,
    reasonCodes: [...new Set(codes)],
    eligible,
    policyVersion: IDEA_POLICY_VERSION,
  };
}

/** The one code that says most about why an idea stands where it stands (the others are kept beside it). */
const TELLING = ["already_offered", "conflicted", "stale_event", "timing_unsupported", "outside_offer", "invented_need", "invented_urgency", "wrong_arithmetic", "no_evidence", "near_copy", "name_swap", "no_example", "thin_profile", "low_confidence", "single_fact", "industry_level", "thin_example", "unknown_citation"];
export const mainReason = (codes: string[]): string => TELLING.find((c) => codes.includes(c)) ?? codes[0] ?? "not_eligible";

/** What becomes of an idea that is not shown for review. */
export function fateOf(idea: IdeaData): "review" | "watch" | "resolve" | "pass" {
  if (idea.eligible) return "review";
  const c = idea.reasonCodes;
  if (c.includes("already_offered")) return "pass";
  if (c.includes("conflicted")) return "resolve";
  const fatal = ["outside_offer", "invented_need", "invented_urgency", "wrong_arithmetic", "near_copy", "name_swap", "stale_event", "timing_unsupported", "no_evidence", "no_example"];
  if (c.some((x) => fatal.includes(x))) return "pass";
  // One strong fact, or an example that is still thin: worth keeping an eye on, not worth an email.
  return "watch";
}

/**
 * The order ideas are offered in, and which are kept: the best first, at most one runner-up, and only when
 * it is a different idea (one idea said twice does not fill the pane). The order is stable: timing, then
 * the number of quotes, then the title.
 */
export function rankIdeas<T extends { title: string; idea: IdeaData }>(ideas: T[]): T[] {
  const order = (a: T, b: T) => b.idea.rubric.timing.score - a.idea.rubric.timing.score || b.idea.evidenceIds.length - a.idea.evidenceIds.length || a.title.localeCompare(b.title);
  const eligible = ideas.filter((i) => i.idea.eligible).sort(order);
  const rest = ideas.filter((i) => !i.idea.eligible).sort(order);
  const text = (i: T) => `${i.title}. ${i.idea.example.lines.join(" ")}`;
  const kept: T[] = [];
  for (const i of eligible) {
    if (kept.length >= 2) break;
    if (kept.some((k) => similarity(text(k), text(i)) >= POLICY.sameIdea || k.title.toLowerCase() === i.title.toLowerCase())) continue;
    kept.push(i);
  }
  // Without anything to review, the one best-placed other idea is kept, so the person sees why nothing was written.
  return kept.length ? kept : rest.slice(0, 1);
}

export interface AssessInput {
  ideas: IdeaData[];
  /** The model's own answer when it found no idea, and why. */
  modelSaidNo: boolean;
  modelReason: string | null;
  /** Too little of the business could be verified to judge it at all. */
  thin: boolean;
  /** Research stopped at the cheap first look because no address is public. */
  stoppedForContact: boolean;
  email: string | null;
  emailSource: string | null;
  emailStatus: string | null;
  suppressed: boolean;
  excludedKind: boolean;
}

/** Six separate answers and one recommendation. A missing address never says "bad fit"; a public one never says "allowed". */
export function assess(i: AssessInput): Assessment {
  const eligible = i.ideas.filter((x) => x.eligible);
  const codes = [...new Set(i.ideas.flatMap((x) => x.reasonCodes))];
  const defeated = i.ideas.length > 0 && i.ideas.every((x) => x.reasonCodes.includes("already_offered"));
  const conflicted = i.ideas.some((x) => x.reasonCodes.includes("conflicted"));
  const stale = i.ideas.length > 0 && i.ideas.every((x) => x.reasonCodes.includes("stale_event"));

  const route: Assessment["route"] = !i.email ? "missing" : i.emailStatus === "invalid" ? "unusable" : i.emailSource === "manual" ? "known" : "published";
  const verification: Assessment["verification"] = !i.email ? "unchecked" : i.emailStatus === "valid" ? "valid" : i.emailStatus === "invalid" ? "invalid" : i.emailStatus === "accept_all" ? "accept_all" : i.emailStatus === "unchecked" || !i.emailStatus ? "unchecked" : "unknown";
  // Nothing here ever says "allowed": that is a decision about a recipient, a sender and a place, made where email is sent.
  const permission: Assessment["permission"] = i.suppressed ? "blocked" : "unknown";

  const fit: Assessment["fit"] = i.excludedKind || defeated || (i.modelSaidNo && !i.thin && !i.stoppedForContact) ? "excluded" : eligible.length ? "strong" : i.ideas.some((x) => x.rubric.fit.score >= 1) ? "plausible" : "unknown";
  const evidence: Assessment["evidence"] = eligible.length ? "sufficient" : conflicted ? "conflicted" : stale ? "stale" : "thin";

  let recommendation: Assessment["recommendation"];
  let reason: string;
  if (i.stoppedForContact) {
    recommendation = "resolve";
    reason = "No usable email address was found on the pages read. Whether this business fits is not known yet: research stopped at the first look.";
  } else if (defeated) {
    recommendation = "pass";
    reason = i.ideas[0]?.contraryNote ?? "Their pages show they already offer this.";
  } else if (fit === "excluded") {
    recommendation = "pass";
    reason = i.modelReason?.trim() || "Nothing on these pages connects to this offer.";
  } else if (eligible.length && route === "missing") {
    recommendation = "resolve";
    reason = "There is an idea worth reviewing, and no usable email address yet.";
  } else if (eligible.length) {
    recommendation = "review_idea";
    reason = "An idea built on what the business itself says is ready for you to judge.";
  } else if (conflicted) {
    recommendation = "resolve";
    reason = "The pages say two things that do not fit together; worth a look before anything is written.";
  } else if (i.thin || !i.ideas.length || fateIsWatch(i.ideas)) {
    recommendation = "watch";
    reason = i.thin ? "Too little about the business could be verified to build an idea on." : "What the pages say is not enough for an idea you could put your name to.";
  } else {
    recommendation = "pass";
    reason = "No idea held up against the checks.";
  }
  return { fit, evidence, route, verification, permission, recommendation, reason, reasonCodes: [...codes, ...(i.stoppedForContact ? ["no_email"] : []), ...(i.thin ? ["thin_evidence"] : [])], policyVersion: IDEA_POLICY_VERSION };
}

const fateIsWatch = (ideas: IdeaData[]) => ideas.some((x) => fateOf(x) === "watch");

/** The older single verdict, for everything that still reads it (lists, the pipeline, older clients). */
export function legacyVerdict(a: Assessment): "qualified" | "needs_review" | "not_a_fit" | "insufficient_evidence" | "no_contact" {
  if (a.reasonCodes.includes("no_email") && a.fit === "unknown") return "no_contact";
  if (a.recommendation === "review_idea") return "qualified";
  if (a.recommendation === "resolve") return a.route === "missing" ? "no_contact" : "needs_review";
  if (a.recommendation === "watch") return "insufficient_evidence";
  return "not_a_fit";
}
