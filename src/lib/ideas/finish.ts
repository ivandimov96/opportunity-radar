/**
 * The second half of research in the idea-first flow: the pages are read (src/lib/jobs/handlers.ts did
 * that, exactly as before), and here they become facts, evidence, up to two ideas for the seller to judge,
 * and an assessment that keeps fit, evidence and contact apart.
 *
 * No email is queued from here, whatever was found: writing starts only when the seller chooses an idea.
 */
import { and, eq, inArray, isNull, ne, or } from "drizzle-orm";
import { batch, getDb, type Tx } from "@/db/client";
import { businesses, evidence, facts, investigations, observations, opportunities, outreachDrafts } from "@/db/schema";
import { AiRefusalError, AiSpendLimitError, AiUnavailableError } from "@/lib/ai/client";
import { getConfig } from "@/lib/config";
import { checkEmailAddress } from "@/lib/email/address";
import { isSuppressed } from "@/lib/email/suppression";
import { newId, nowIso } from "@/lib/ids";
import { MEASURED_KEYS, MIN_VERIFIED_FOR_VERDICT, MIN_VERIFIED_SINGLE_PAGE, pickEmail } from "@/lib/jobs/handlers";
import { logActivity, syncStageWithVerdict } from "@/lib/pipeline/prospects";
import type { DetectedFact } from "@/lib/research/detect";
import { locateQuote, textDigest } from "@/lib/research/evidence";
import { QUALIFY_MIN_CONFIDENCE } from "@/lib/scoring/qualify";
import { priorityScore, scoreOpportunity } from "@/lib/scoring/score";
import { sellerForBusiness } from "@/lib/offer-versions";
import { getSettings } from "@/lib/settings";
import { recordEvent } from "./events";
import { assess, evaluateIdea, fateOf, legacyVerdict, mainReason, rankIdeas, type EvidenceRef } from "./policy";
import { IDEAS_PROMPT_VERSION, sellerWords } from "./prompt";
import { researchIdeas, type IdeaResearchOutcome } from "./research";
import type { Assessment, IdeaData } from "./types";

type Business = typeof businesses.$inferSelect;
interface FetchedPage {
  url: string;
  kind: string;
  content: { title: string | null; text: string } | null;
}

export interface FinishInput {
  biz: Business;
  invId: string;
  runId: string | null;
  fetched: FetchedPage[];
  failedCount: number;
  detected: DetectedFact[];
  pageVersions: Map<string, { id: string; text: string }>;
  notes: string[];
  creditsUsed: number;
  started: number;
  signal: AbortSignal;
  now?: Date;
}

/** Research stopped at the first look because no address is public: fit is not known, and that is what is recorded. */
export async function recordNoEmailStop(biz: Business, invId: string, runId: string | null): Promise<void> {
  const db = await getDb();
  const assessment: Assessment = assess({ ideas: [], modelSaidNo: false, modelReason: null, thin: false, stoppedForContact: true, email: null, emailSource: null, emailStatus: null, suppressed: false, excludedKind: biz.kind === "chain" });
  await db.update(investigations).set({ assessment, runId, promptVersion: IDEAS_PROMPT_VERSION }).where(eq(investigations.id, invId));
  await db.update(businesses).set({ statusMessage: "No usable email found; saved for later", updatedAt: nowIso() }).where(eq(businesses.id, biz.id));
  await recordEvent("probed", { businessId: biz.id, offerVersionId: biz.offerVersionId, runId });
  await recordEvent("no_email", { businessId: biz.id, offerVersionId: biz.offerVersionId, runId });
}

export async function finishWithIdeas(input: FinishInput): Promise<void> {
  const { biz, invId, runId, fetched, detected, pageVersions, notes, signal } = input;
  const businessId = biz.id;
  const db = await getDb();
  const cfg = getConfig();
  const now = input.now ?? new Date();
  const settings = await getSettings();
  const { seller, offerVersionId } = await sellerForBusiness(biz, settings);
  await db.update(investigations).set({ offerVersionId, runId, promptVersion: IDEAS_PROMPT_VERSION }).where(eq(investigations.id, invId));

  const asFacts = (list: DetectedFact[]) => list.map((d) => ({ key: d.key, status: d.status === "unknown" ? ("not_found" as const) : d.status, value: d.value, evidenceQuote: d.evidenceQuote, sourceUrl: d.sourceUrl }));
  let outcome: IdeaResearchOutcome | null = null;
  let aiSkipped: string | null = cfg.ai.enabled ? null : "AI is not configured";
  const warnings: string[] = [];
  signal.throwIfAborted();
  if (cfg.ai.enabled) {
    try {
      outcome = await researchIdeas({ id: biz.id, name: biz.name, city: biz.city, region: biz.region, category: biz.category }, fetched.map((p) => ({ url: p.url, kind: p.kind, title: p.content!.title, text: p.content!.text })), detected, {
        listing: biz.reviewCount != null ? `${biz.rating ?? "unrated"} rating from ${biz.reviewCount} reviews on Google Maps` : null,
        seller,
        focus: biz.researchFocus,
      });
      warnings.push(...outcome.warnings);
      if (outcome.rejected.length) notes.push(`Rejected ${outcome.rejected.length} model fact(s)/observation(s) whose evidence could not be verified verbatim`);
    } catch (err) {
      if (err instanceof AiSpendLimitError || err instanceof AiRefusalError || err instanceof AiUnavailableError) {
        aiSkipped = err.message;
        notes.push(`AI research skipped: ${err.message}`);
      } else throw err;
    }
  }
  const finalFacts: { key: string; status: "verified" | "not_found"; value: string | null; evidenceQuote: string | null; sourceUrl: string | null; quoteStart?: number; quoteEnd?: number }[] = outcome ? outcome.facts : asFacts(detected);
  const finalObservations = outcome?.observations ?? [];

  // The exact words each fact rests on, with their place in the page version read in this run.
  const evidenceRows: (typeof evidence.$inferInsert)[] = [];
  const evidenceFor = (x: { evidenceQuote: string | null; sourceUrl: string | null; quoteStart?: number; quoteEnd?: number }): { id: string | null; quote: string | null } => {
    const page = x.sourceUrl ? pageVersions.get(x.sourceUrl) : undefined;
    if (!page || !x.evidenceQuote) return { id: null, quote: x.evidenceQuote };
    const at = x.quoteStart != null && x.quoteEnd != null && page.text.slice(x.quoteStart, x.quoteEnd) === x.evidenceQuote ? { start: x.quoteStart, end: x.quoteEnd, quote: x.evidenceQuote } : locateQuote(x.evidenceQuote, page.text);
    if (!at) return { id: null, quote: x.evidenceQuote };
    const id = newId();
    evidenceRows.push({ id, businessId, pageId: page.id, quote: at.quote, startOffset: at.start, endOffset: at.end, textDigest: textDigest(page.text) });
    return { id, quote: at.quote };
  };
  const factRows = finalFacts.map((f) => ({ f, ev: f.status === "verified" ? evidenceFor(f) : { id: null, quote: f.evidenceQuote } }));
  const observationRows = finalObservations.map((o) => ({ o, ev: evidenceFor(o) }));

  // Everything an idea may cite, by the ref the model used. Only what has an evidence row counts.
  const refs = new Map<string, EvidenceRef>();
  for (const { o, ev } of observationRows) refs.set(o.ref.toLowerCase(), { ref: o.ref, evidenceId: ev.id, quote: ev.quote ?? o.evidenceQuote, sourceUrl: o.sourceUrl });
  for (const { f, ev } of factRows) if (f.status === "verified" && ev.id && !MEASURED_KEYS.has(f.key)) refs.set(f.key.toLowerCase(), { ref: f.key, evidenceId: ev.id, quote: ev.quote ?? "", sourceUrl: f.sourceUrl });

  // Ideas already kept for other businesses under this offer: the same example with another name on it is not an idea.
  const peers = await db.select({ idea: opportunities.idea }).from(opportunities).where(and(ne(opportunities.businessId, businessId), offerVersionId ? eq(opportunities.offerVersionId, offerVersionId) : isNull(opportunities.offerVersionId))).limit(60);
  const peerExamples = peers.map((p) => (p.idea?.example.lines ?? []).join(" ")).filter(Boolean);

  const verifiedKeys = new Set(finalFacts.filter((f) => f.status === "verified").map((f) => f.key));
  const contentVerified = [...verifiedKeys].filter((k) => !MEASURED_KEYS.has(k)).length + finalObservations.length;
  const thin = contentVerified < MIN_VERIFIED_FOR_VERDICT || (fetched.length <= 1 && contentVerified < MIN_VERIFIED_SINGLE_PAGE);

  const evaluated = (outcome?.ideas ?? []).map((raw) => {
    const idea = evaluateIdea({ idea: raw, evidence: refs, sellerText: sellerWords(seller), now, peerExamples });
    // The floors that held before this flow still hold: enough verified about the business, and a confidence of 60.
    const score = scoreOpportunity({ category: "other", aiRatings: { value: 1 + idea.rubric.usefulness.score * 2, feasibility: 1 + idea.rubric.fit.score * 2, evidenceStrength: 1 + idea.rubric.evidence.score * 2 }, implementationEffort: "small", reusability: "medium", supportingVerifiedCount: idea.evidenceIds.length, supportingGapCount: 0, totalVerifiedFacts: verifiedKeys.size + finalObservations.length, pagesResearched: fetched.length, assumptionCount: idea.unknowns.length });
    const floor: string[] = [];
    if (idea.eligible && thin) floor.push("thin_profile");
    if (idea.eligible && score.confidence < QUALIFY_MIN_CONFIDENCE) floor.push("low_confidence");
    const kept: IdeaData = floor.length ? { ...idea, eligible: false, reasonCodes: [...idea.reasonCodes, ...floor] } : idea;
    return { title: raw.title.trim().slice(0, 140), idea: kept, score };
  });
  const kept = rankIdeas(evaluated);

  // Contact: the address the site publishes, where it was found, and whether its domain accepts mail.
  const verifiedEmail = finalFacts.find((f) => f.key === "email" && f.status === "verified") ?? null;
  const email = pickEmail(biz.email, verifiedEmail?.value ?? null, biz.websiteDomain);
  const fromSite = Boolean(email && verifiedEmail?.value === email);
  const emailCheck = email ? await checkEmailAddress(email, { mx: cfg.RESEARCH_FOOTPRINT }) : null;
  const emailSource = email ? (fromSite ? "site" : (biz.emailSource ?? "listing")) : null;
  const phoneFact = finalFacts.find((f) => f.key === "phone" && f.status === "verified")?.value ?? null;
  const contactFact = finalFacts.find((f) => f.key === "contact_person" && f.status === "verified")?.value ?? null;
  const summaryFact = finalFacts.find((f) => f.key === "summary" && f.status === "verified");

  const assessment = assess({ ideas: kept.map((k) => k.idea), modelSaidNo: Boolean(outcome) && outcome!.verdict === "no_idea", modelReason: outcome?.verdictReason ?? aiSkipped, thin, stoppedForContact: false, email, emailSource, emailStatus: emailCheck?.status ?? null, suppressed: email ? await isSuppressed(email) : false, excludedKind: biz.kind === "chain" });
  const verdict = legacyVerdict(assessment);
  const best = kept.find((k) => k.idea.eligible) ?? null;
  const statusMessage = assessment.recommendation === "review_idea" ? `Idea to review: ${best!.title}` : assessment.recommendation === "resolve" ? "To resolve before anything is written" : assessment.recommendation === "watch" ? "Saved to watch: not enough for an idea yet" : "Passed: no idea held up";

  const writes = (db: Tx) => [
    db.delete(facts).where(eq(facts.businessId, businessId)),
    ...evidenceRows.map((e) => db.insert(evidence).values(e)),
    ...factRows.map(({ f, ev }) => db.insert(facts).values({ id: newId(), businessId, investigationId: invId, key: f.key, status: f.status, value: f.value, evidenceQuote: ev.quote, evidenceId: ev.id, sourceUrl: f.sourceUrl, method: detected.some((d) => d.key === f.key && d.status === f.status && d.value === f.value) ? "detected" : "ai" })),
    db.delete(observations).where(eq(observations.businessId, businessId)),
    ...observationRows.map(({ o, ev }) => db.insert(observations).values({ id: newId(), businessId, investigationId: invId, ref: o.ref, kind: o.kind, statement: o.statement, evidenceQuote: ev.quote ?? o.evidenceQuote, evidenceId: ev.id, sourceUrl: o.sourceUrl })),
    // The ideas of THIS offer are replaced; what was decided for another offer stays as it is.
    db.delete(opportunities).where(and(eq(opportunities.businessId, businessId), offerVersionId ? or(eq(opportunities.offerVersionId, offerVersionId), isNull(opportunities.offerVersionId)) : isNull(opportunities.offerVersionId))),
    ...kept.map(({ title, idea, score }, i) => {
      const fate = fateOf(idea);
      return db.insert(opportunities).values({
        id: newId(),
        investigationId: invId,
        businessId,
        category: "other",
        title,
        problemHypothesis: idea.observation,
        proposedSolution: idea.possibleUse,
        whyNotExistingTool: idea.contraryNote,
        expectedValue: null,
        supportingFactKeys: idea.evidenceRefs,
        assumptions: idea.unknowns,
        validationQuestions: [],
        implementationEffort: "small",
        reusability: "medium",
        risks: [],
        salesAngle: null,
        aiRatings: { value: 1 + idea.rubric.usefulness.score * 2, feasibility: 1 + idea.rubric.fit.score * 2, evidenceStrength: 1 + idea.rubric.evidence.score * 2 },
        attractivenessScore: score.attractiveness,
        confidenceScore: score.confidence,
        scoreBreakdown: score.breakdown,
        rank: i + 1,
        source: "ai",
        role: i === 0 ? "primary" : "secondary",
        components: null,
        whyRelevant: idea.relevance,
        scope: "existing",
        promptVersion: IDEAS_PROMPT_VERSION,
        offerVersionId,
        idea,
        // An idea the rules set aside is recorded as set aside by the rules, with the code: never as the seller's choice.
        reviewStatus: fate === "review" || fate === "resolve" ? "pending" : fate === "watch" ? "watch" : "passed",
        reviewReason: fate === "review" || fate === "resolve" ? null : `rule:${mainReason(idea.reasonCodes)}`,
      });
    }),
    db
      .update(businesses)
      .set({ status: "profiled", statusMessage, verdict, verdictReasons: [assessment.reason], summary: summaryFact?.value ?? null, email, emailSource, emailSourceUrl: email ? (fromSite ? verifiedEmail!.sourceUrl : biz.emailSourceUrl) : null, emailStatus: emailCheck?.status ?? null, contactName: contactFact ? contactFact.slice(0, 80) : null, phone: biz.phone ?? phoneFact, bestAttractiveness: best?.score.attractiveness ?? null, bestConfidence: best?.score.confidence ?? null, priority: best ? priorityScore(best.score.attractiveness, best.score.confidence) : null, investigatedAt: nowIso(), updatedAt: nowIso() })
      .where(eq(businesses.id, businessId)),
    db
      .update(investigations)
      .set({ status: "done", finishedAt: nowIso(), durationMs: Date.now() - input.started, pagesFetched: fetched.length, pagesFailed: input.failedCount, factsVerified: verifiedKeys.size + finalObservations.length, factsRejected: outcome?.rejected.length ?? 0, model: outcome?.model ?? null, costUsd: outcome?.costUsd ?? 0, creditsUsed: input.creditsUsed, workflows: [], verdict, verdictReason: assessment.reason, warnings, notes, assessment })
      .where(eq(investigations.id, invId)),
    // An unsent email rests on an idea of the research that was just replaced: it is withdrawn, not left to go out.
    db.update(outreachDrafts).set({ status: "archived", updatedAt: nowIso() }).where(and(eq(outreachDrafts.businessId, businessId), inArray(outreachDrafts.status, ["needs_review", "ready", "approved", "excluded"]), offerVersionId ? or(eq(outreachDrafts.offerVersionId, offerVersionId), isNull(outreachDrafts.offerVersionId)) : isNull(outreachDrafts.offerVersionId))),
  ] as const;
  signal.throwIfAborted();
  await batch(writes);
  await logActivity(businessId, "system", `Researched in ${((Date.now() - input.started) / 1000).toFixed(1)}s: ${fetched.length} page(s), ${verifiedKeys.size} verified facts, ${finalObservations.length} observation(s), ${input.creditsUsed} Firecrawl credit(s). ${assessment.reason}${best ? ` Idea: “${best.title}”.` : ""}`, { investigationId: invId, verdict, recommendation: assessment.recommendation });
  await syncStageWithVerdict(businessId, verdict);
  const at = { businessId, offerVersionId, runId };
  await recordEvent("probed", at);
  await recordEvent("researched", at, { pages: fetched.length });
  if (assessment.evidence === "sufficient") await recordEvent("sufficient_evidence", at);
  if (best) await recordEvent("eligible_idea", at);
}
