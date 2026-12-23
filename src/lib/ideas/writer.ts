/**
 * Writing and checking an email in the idea-first flow.
 *
 * The writer gets one idea the seller chose, the few quotes it rests on, and the seller's own words, and
 * writes one email, once. Nothing is rewritten on its own: a second version is something the seller asks
 * for. The fixed rules run first; then a reader that did not write the email lists what it claims and
 * implies and sets each against its source. Anything unsupported, overstated, unreadable or unchecked
 * holds the email, and a person cannot approve through that.
 *
 * Length and shape are advice here (a good 29- or 79-word email passes); what an email says about the
 * recipient is not.
 */
import { z } from "zod";
import type { DraftIssue, DraftValidation } from "@/db/schema";
import { AiRefusalError, AiSpendLimitError, AiUnavailableError, callStructured } from "@/lib/ai/client";
import { compareWithWriter } from "@/lib/ai/outreach";
import { UNTRUSTED_NOTICE } from "@/lib/ai/prompts";
import { EmailCheckSchema, OUTREACH_SCHEMA_VERSION } from "@/lib/ai/schemas";
import { getConfig } from "@/lib/config";
import { nowIso } from "@/lib/ids";
import type { EvidenceItem, EvidencePack } from "@/lib/outreach/evidence";
import { capitalizeSubject, checkEmailText, hasBlock, locateClaims, stripSignoff, VALIDATOR_VERSION, wordCount, type EmailText } from "@/lib/outreach/validate";
import type { WrittenStep } from "@/lib/outreach/steps";
import type { IdeaData } from "./types";

export const IDEA_WRITER_VERSION = "idea-email-1";
export const IDEA_CHECK_VERSION = "idea-check-1";
export const IDEA_VALIDATOR_VERSION = `${VALIDATOR_VERSION}+editorial-1`;
/** What every check of this flow is recorded with. */
export const IDEA_CHECK_VERSIONS = { prompt: IDEA_WRITER_VERSION, checkPrompt: IDEA_CHECK_VERSION, schema: OUTREACH_SCHEMA_VERSION, validator: IDEA_VALIDATOR_VERSION };

/** What a first email is advised to be. Advice: a warning, never a refusal. */
export const SUGGESTED_WORDS = { min: 35, max: 85 } as const;
/** What cannot be sent whatever it says: beyond this an email is not a first note any more. */
export const MAX_BODY_CHARS = 2500;

const WRITER_RULES = `Hard rules:
- Every statement about the recipient comes from THEIR OWN WORDS below. List each one in claims (kind "prospect_fact") with the refs that support it. If you cannot support it, do not write it.
- What the sender can do comes from THE SENDER below. List each such statement in claims (kind "seller_claim", refs ["seller"]). Shorten, never enlarge: no location, no years, no clients, no results that are not given there.
- The suggestion itself is the chosen idea. List it in claims (kind "proposal", refs ["idea"]). It is an offer of something useful. It is never worded as a problem they have.
- Never state or imply that they lack, miss, lose or struggle with anything, and never ask it as a question either ("are customers finding it hard to ...?" is the same claim with a question mark).
- No invented pain, no hidden diagnosis, no loss, no missing feature, no sales promise, no fake familiarity, no timing you were not given ("recently", "now that", "as you grow").
- Never say that something already exists (an audit, a file, a link, a prototype, an attachment) and never say you are, or were, their customer.
- A value you use that is not theirs (a sample width, a sample price) must be one of the sample values given below and must read as an example ("say", "for example", "a $50 seat would ...").
- Do not open with how you found them or with a wish: no "I noticed", "I came across", "I hope this finds you well", "quick question". No generic compliment, no list of their services read back to them.
- No "unlock", "streamline", "leverage", "seamless", "game-changer", no guaranteed anything, no urgency, no request for a 15-minute call, no calendar link, no other link, no email address.
- Plain text. Short sentences. Familiar nouns. No bullet lists, no bold, no emojis, no placeholders, no exclamation marks, no forced lowercase.
- Do not add a sign-off name, company, address or opt-out line: the signature is appended automatically.`;

export const IDEA_WRITER_SYSTEM = `You write one short first email from a seller to a business, about one idea the seller has chosen for that business.

Write as one human with one useful idea for the recipient. A reader should recognize a real detail about their business and understand the example without taking a meeting. Lead with the useful suggestion or with the detail, whichever feels natural. Use familiar nouns and short sentences. Include only as much about the seller as makes the offer clear. Offer one next step, the one given below, that the seller can actually fulfil. Start with the greeting you are given. Mention uncertainty only if it matters.

If there is no honest way to connect these facts to this offer, do not write: answer with abstain = true and one sentence saying why. That is a full and correct answer.

Shape, as advice and not as a formula: a subject of two to five plain, true words; about 35 to 85 words in the body; the example shown inside the message whenever it fits in a line or two. Emails that follow one template read as a template: let the idea decide the shape.

${WRITER_RULES}
${UNTRUSTED_NOTICE}`;

export const IDEA_FOLLOWUP_SYSTEM = `You write one short follow-up to a first email that went unanswered. It is sent in the same thread.

A follow-up is worth sending only when it adds something useful that the first email did not say: one more concrete detail of the same idea, built from their own words below. If there is nothing new and useful to add, do not write: answer with abstain = true and say so. No guilt, no "just checking in", no "bumping this", no reminder that they did not answer, no second pitch.

Two or three sentences, about 20 to 50 words. Start with the greeting you are given. End with the one question that makes it easy to answer.

${WRITER_RULES}
${UNTRUSTED_NOTICE}`;

export const IDEA_CHECK_SYSTEM = `You verify an outreach email. You did not write it and you owe it nothing.

Read the full subject, the body and the context afresh. Enumerate every explicit and implied claim, including leading questions, presuppositions, and claims the writer may not have listed. Check each against the correct source: what the recipient business says (THEIR OWN WORDS, by ref), what the sender can do (THE SENDER, ref "seller"), and the chosen idea (ref "idea"). Check the party, the branch, the date and the offer.

For each statement give a verdict:
- "supported": the source states it (give the refs). A quoted fact supports the fact. It does not support an alleged impact of it: "you ask for a photo of each window" is supported by that quote; "so estimates take you longer" is not.
- "hypothesis": a conditional proposal of something the sender would make or do. Acceptable only when the capability is in THE SENDER, the inputs are in THEIR OWN WORDS, and the email does not claim the recipient needs it.
- "overstated": the source states part of it and the email says more: "only", "always", "all", "never", a number, a consequence, a comparison.
- "unsupported": it asserts or presupposes something no source states. That includes: that the business lacks, misses, loses or struggles with anything (also as a question); an invented name; urgency or timing ("recently", "now that"); a promise of delivery, price or result; a statement that a file, link, audit or attachment exists; a comparison with other businesses; a thread that pretends to continue an earlier exchange.

In "text" give the smallest span of the email that carries the problem, copied exactly. In "note" give a plain-language reason a non-specialist understands.

When you are unsure whether a source supports a statement, it is "unsupported". Fail closed.

Also list tone problems, if any: pressure, flattery, an advert's wording, an opening about how they were found, an offer that stays unclear.
${UNTRUSTED_NOTICE}`;

export const IdeaEmailSchema = z.object({
  abstain: z.boolean().describe("True when there is no honest way to connect these facts to this offer. Then subject and body are empty."),
  abstain_reason: z.string().describe("One sentence. Empty unless abstain."),
  subject: z.string(),
  body: z.string().describe("The full message body, plain text, no placeholders, no signature."),
  next_action: z.string().describe("The one thing the email asks the recipient to do, in a few words."),
  claims: z
    .array(z.object({ text: z.string().describe("A phrase copied exactly from the subject or the body."), kind: z.enum(["prospect_fact", "seller_claim", "proposal"]), refs: z.array(z.string()).describe("Refs from THEIR OWN WORDS, or [\"seller\"], or [\"idea\"].") }))
    .describe("Every claim in the subject and the body, mapped to what supports it."),
});

export interface IdeaWriterContext {
  business: { id: string; name: string; city?: string | null; region?: string | null };
  greeting: string;
  /** The sender in their own words: what they offer, what customers get, what they can back up, and the one next step. */
  sender: { name: string; company: string; offer: string; result?: string; proof?: string; nextStep: string; voiceSamples?: string };
  idea: { title: string; data: IdeaData };
  /** The quotes the idea rests on, and those that speak against it. Nothing else of the research is passed. */
  excerpts: EvidenceItem[];
  contrary: EvidenceItem[];
  step: WrittenStep;
  firstEmail?: { subject: string; body: string } | null;
  others: { subject: string; body: string; label: string }[];
  /** "rewrite": the same idea in other words. Never a new idea. */
  feedback?: string | null;
}

export function buildIdeaEmailInput(ctx: IdeaWriterContext): string {
  const d = ctx.idea.data;
  const quote = (e: EvidenceItem) => `[${e.ref}] "${(e.quote ?? e.text).replace(/\s+/g, " ").slice(0, 260)}"`;
  return `Recipient: ${ctx.business.name}${ctx.business.city ? `, ${ctx.business.city}` : ""}
Greeting to start with: ${ctx.greeting}

THE SENDER (ref "seller"; the whole of what may be said about the sender):
- Name: ${ctx.sender.name || "(not given)"}${ctx.sender.company ? `, ${ctx.sender.company}` : ""}
- Offers: ${ctx.sender.offer}${ctx.sender.result ? `\n- What their customers get: ${ctx.sender.result}` : ""}${ctx.sender.proof ? `\n- Can back up: ${ctx.sender.proof}` : ""}
- The one next step to offer: ${ctx.sender.nextStep}

THE CHOSEN IDEA (ref "idea"):
- In one line: ${ctx.idea.title}
- What the sender would make or do: ${d.possibleUse}
- The small example:
${d.example.lines.map((l) => `    ${l}`).join("\n")}${d.example.hasSampleValues ? "\n  (values in the example that are not in their own words are samples: use them only as an example)" : ""}
- Why it fits: ${d.relevance}
- Not known: ${d.unknowns.join("; ") || "(nothing listed)"}

<website_content>
THEIR OWN WORDS (the only facts about the recipient):
${ctx.excerpts.map(quote).join("\n") || "(nothing)"}${ctx.contrary.length ? `\n\nWHAT SPEAKS AGAINST THE IDEA (do not contradict it):\n${ctx.contrary.map(quote).join("\n")}` : ""}
</website_content>
${ctx.firstEmail ? `\nTHE FIRST EMAIL (already sent, unanswered):\nSubject: ${ctx.firstEmail.subject}\n${ctx.firstEmail.body}\n` : ""}${ctx.sender.voiceSamples?.trim() ? `\nHOW THE SENDER WRITES (style only: contractions, greeting, length, formality. Never copy its names, clients, results, links or promises):\n${ctx.sender.voiceSamples.trim().slice(0, 1500)}\n` : ""}${ctx.others.length ? `\nOTHER EMAILS ALREADY WRITTEN (do not repeat their opening or their subject):\n${ctx.others.slice(0, 5).map((o) => `- ${o.subject}: ${o.body.split("\n").filter(Boolean).slice(1, 2).join(" ").slice(0, 120)}`).join("\n")}\n` : ""}${ctx.feedback?.trim() ? `\nThe sender asked for this version to be different in this way (the idea stays the same): ${ctx.feedback.trim().slice(0, 300)}\n` : ""}
Write the email, or abstain.`;
}

/** Things an email of this flow may not say, whatever else it says. */
const FAKE_ARTIFACT = /\b(?:attached|attachment|i(?:'ve| have) (?:put together|prepared|built|made|recorded)|here(?:'s| is) (?:a|the) (?:link|audit|report|mock-?up|prototype|video)|see (?:the )?(?:link|file) below)\b/i;
const FOUND_YOU = /\b(?:i noticed|i came across|i stumbled|i was (?:browsing|looking at)|hope this (?:email |message )?finds you|quick question)\b/i;
const MEETING_ASK = /\b(?:15|fifteen|10|ten|20|twenty|30|thirty)[- ]minutes?\b|\b(?:quick|short|brief) (?:call|chat)\b|\bhop on a call\b/i;
const CUSTOMER_CLAIM = /\b(?:as (?:a|one of your) customers?|i(?:'m| am) (?:a|one of your) customers?|when i (?:ordered|booked|visited))\b/i;

/** Checks that are advice in this flow: an email is not held for its length or its shape. */
const EDITORIAL = new Set(["too_long", "too_short", "long_sentence", "no_question", "length_unknown"]);

export interface IdeaCheckContext {
  pack: EvidencePack;
  step: number;
  others: { subject: string; body: string; label: string }[];
  /** The sender's own words and the sample values of the chosen example: figures from there are theirs to use. */
  senderSays: string;
  callIsTheAsk?: boolean;
}

/** The fixed checks, with length and shape as advice and the rules of this flow added. Pure. */
export function checkIdeaEmail(email: EmailText, ctx: IdeaCheckContext): DraftIssue[] {
  const base = checkEmailText(email, { pack: ctx.pack, bookingLink: null, step: ctx.step, others: ctx.others, senderSays: ctx.senderSays, callIsTheAsk: ctx.callIsTheAsk });
  const issues: DraftIssue[] = base.map((i) => (EDITORIAL.has(i.code) && i.severity === "block" ? { severity: "warn" as const, code: i.code, message: `Optional: ${i.message}` } : i));
  const all = `${email.subject}\n${email.body}`;
  const block = (code: string, message: string) => issues.push({ severity: "block", code, message });
  if (email.body.length > MAX_BODY_CHARS) block("too_large", `The email is ${email.body.length} characters long; a first note this long is not sent. Shorten it.`);
  const fake = FAKE_ARTIFACT.exec(all);
  if (fake) block("fabricated_artifact", `Says that something already exists or is attached ("${fake[0]}"). Nothing is attached, and nothing was made yet.`);
  const found = FOUND_YOU.exec(all);
  if (found && ctx.step === 0) block("stock_opening", `Uses a stock opening ("${found[0]}"). Start with the detail or the suggestion.`);
  const meeting = MEETING_ASK.exec(all);
  if (meeting && !ctx.callIsTheAsk) block("meeting_request", `Asks for a call ("${meeting[0]}"). The next step is the one you offer, not a meeting.`);
  const customer = CUSTOMER_CLAIM.exec(all);
  if (customer) block("false_familiarity", `Implies you are their customer ("${customer[0]}").`);
  if (ctx.step === 0) {
    const n = wordCount(email.body);
    if (n > SUGGESTED_WORDS.max && !issues.some((i) => i.code === "too_long")) issues.push({ severity: "warn", code: "could_be_shorter", message: `Optional: ${n} words. Could be shorter; about ${SUGGESTED_WORDS.min} to ${SUGGESTED_WORDS.max} reads best.` });
  }
  return issues;
}

type Failure = NonNullable<DraftValidation["checkFailure"]>;
function failureOf(err: unknown): Failure | null {
  if (err instanceof AiSpendLimitError) return "budget";
  if (err instanceof AiRefusalError) return "refused";
  if (err instanceof AiUnavailableError) return "unavailable";
  if (err instanceof Error && /schema|parse|JSON|malformed|truncat|max_tokens/i.test(err.message)) return "malformed";
  return null;
}

/** The pack the checker and the fixed rules see: the idea's quotes, and two refs of their own for the sender and the idea. */
export function ideaPack(excerpts: EvidenceItem[], contrary: EvidenceItem[], seller: string, idea: { title: string; data: IdeaData }): EvidencePack {
  const verified: EvidenceItem[] = [...excerpts, ...contrary, { ref: "seller", label: "the sender", text: seller.replace(/\s+/g, " ").slice(0, 900), quote: null, sourceUrl: null }, { ref: "idea", label: "the chosen idea", text: `${idea.title}. ${idea.data.possibleUse} ${idea.data.example.lines.join(" / ")}`, quote: null, sourceUrl: null }];
  return { verified, notSeen: [], haystack: verified.map((v) => `${v.text} ${v.quote ?? ""}`).join(" \n ").toLowerCase() };
}

export interface IdeaCheckResult {
  issues: DraftIssue[];
  statements: NonNullable<DraftValidation["statements"]>;
  model: string | null;
  costUsd: number;
  ms: number;
  failure: Failure | null;
}

/** The independent reader. When it gives no verdict, that is a result of its own: the email is held, never passed. */
export async function checkIdeaEmailIndependently(email: EmailText, pack: EvidencePack, businessId: string): Promise<IdeaCheckResult> {
  const started = Date.now();
  const user = `<website_content>
THEIR OWN WORDS, THE SENDER AND THE CHOSEN IDEA (by ref):
${pack.verified.map((e) => `[${e.ref}] ${e.quote ? `"${e.quote.replace(/\s+/g, " ").slice(0, 260)}"` : e.text}`).join("\n")}
</website_content>

EMAIL TO VERIFY
Subject: ${email.subject}

${email.body}

List the statements and the tone problems.`;
  let res: Awaited<ReturnType<typeof callStructured<typeof EmailCheckSchema>>>;
  try {
    res = await callStructured({ stage: "check", effort: "low", system: IDEA_CHECK_SYSTEM, user, schema: EmailCheckSchema, businessId, maxTokens: 6000 });
  } catch (err) {
    const failure = failureOf(err);
    if (!failure) throw err;
    const why = { unavailable: "the checking service could not be reached", refused: "the checking service declined to answer", budget: "the budget for AI is used up", malformed: "its answer could not be read" }[failure];
    return { issues: [{ severity: "block", code: "check_unavailable", message: `The independent check did not run (${why}). Nothing has verified what this email says, so it cannot be approved yet.` }], statements: [], model: null, costUsd: 0, ms: Date.now() - started, failure };
  }
  const issues = compareWithWriter(res.data.statements, email, pack).map((i) => (i.code === "unsupported_statement" || i.code === "overstated_statement" ? { ...i, message: `Unsupported claim, edit required. ${i.message}` } : i));
  for (const t of res.data.tone_problems) issues.push({ severity: "warn", code: "tone", message: `Tone: ${t}` });
  return { issues, statements: res.data.statements.map((s) => ({ text: s.text, verdict: s.verdict, evidence: s.evidence })), model: res.model, costUsd: res.usage.costUsd, ms: Date.now() - started, failure: null };
}

export type IdeaEmailOutcome =
  | { abstained: true; reason: string; model: string; costUsd: number }
  | { abstained: false; email: EmailText; nextAction: string; validation: DraftValidation; model: string; costUsd: number };

const SYSTEM_FOR_STEP: Partial<Record<WrittenStep, string>> = { 0: IDEA_WRITER_SYSTEM, 1: IDEA_FOLLOWUP_SYSTEM };

/** One email, written once and checked. No second attempt on its own: that is the seller's to ask for. */
export async function writeIdeaEmail(ctx: IdeaWriterContext): Promise<IdeaEmailOutcome> {
  const cfg = getConfig();
  const system = SYSTEM_FOR_STEP[ctx.step];
  if (!system) throw new Error(`The idea-first flow writes a first email and one follow-up; step ${ctx.step} is not written here.`);
  const res = await callStructured({ stage: "outreach", effort: cfg.AI_OUTREACH_EFFORT, system, user: buildIdeaEmailInput(ctx), schema: IdeaEmailSchema, businessId: ctx.business.id, maxTokens: 6000 });
  let costUsd = res.usage.costUsd;
  if (res.data.abstain || !res.data.body.trim()) return { abstained: true, reason: (res.data.abstain_reason || "The writer found no honest way to connect these facts to this offer.").trim().slice(0, 300), model: res.model, costUsd };

  const sellerText = [ctx.sender.offer, ctx.sender.result, ctx.sender.proof, ctx.sender.nextStep].filter(Boolean).join("\n");
  const pack = ideaPack(ctx.excerpts, ctx.contrary, sellerText, ctx.idea);
  const email: EmailText = { subject: ctx.step > 0 && ctx.firstEmail ? ctx.firstEmail.subject : capitalizeSubject(res.data.subject), body: stripSignoff(res.data.body, ctx.sender.name), claims: [] };
  const evidenceOf = new Map(pack.verified.map((v) => [v.ref, v.evidenceId ?? null]));
  email.claims = locateClaims(email.body, res.data.claims.map((c) => ({ text: c.text, factKeys: [...new Set(c.refs)] }))).map((c) => ({ ...c, evidenceIds: c.factKeys.map((k) => evidenceOf.get(k)).filter((x): x is string => Boolean(x)) }));
  const validation = await validateIdeaEmail(email, { pack, step: ctx.step, others: ctx.others, senderSays: `${sellerText}\n${ctx.idea.data.example.lines.join("\n")}`, businessId: ctx.business.id });
  costUsd += validation.costUsd;
  return { abstained: false, email, nextAction: res.data.next_action.trim().slice(0, 160), validation: validation.validation, model: res.model, costUsd };
}

/** The fixed checks, then (only when they pass) the independent reader. Used for a new email and for "Check changes". */
export async function validateIdeaEmail(email: EmailText, ctx: IdeaCheckContext & { businessId: string }): Promise<{ validation: DraftValidation; costUsd: number }> {
  const issues = checkIdeaEmail(email, ctx);
  let statements: DraftValidation["statements"];
  let checkedBy: string | null = null;
  let checkMs: number | undefined;
  let checkFailure: Failure | null = null;
  let costUsd = 0;
  // The independent reader costs a call: it is not spent on an email the fixed rules already hold.
  if (!hasBlock(issues)) {
    const chk = await checkIdeaEmailIndependently(email, ctx.pack, ctx.businessId);
    costUsd = chk.costUsd;
    issues.push(...chk.issues);
    statements = chk.failure ? undefined : chk.statements;
    checkedBy = chk.model;
    checkMs = chk.ms;
    checkFailure = chk.failure;
  }
  return { validation: { passed: !hasBlock(issues), issues, statements, checkedBy, checkedAt: nowIso(), versions: IDEA_CHECK_VERSIONS, checkMs, checkFailure }, costUsd };
}
