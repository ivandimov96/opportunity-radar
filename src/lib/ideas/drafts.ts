/**
 * What the seller does with an idea, and the email that follows from it.
 *
 *   review an idea   → use it, pass on it (with a reason), or watch it. Costs nothing, can be undone.
 *   write            → only for an idea that was chosen; one email, once (a job; the cost was shown first).
 *   edit             → the text is the seller's; readiness is gone at once until it is checked again.
 *   check changes    → a job on the exact text that was frozen; a result for older text never lands on newer.
 *   approve          → only an email whose checks passed. A person cannot approve through a factual block.
 *
 * Approving never queues a send: that stays a separate decision (src/lib/outreach/send.ts, decideSend).
 */
import { and, eq, inArray, ne } from "drizzle-orm";
import { batch, firstRow, getDb } from "@/db/client";
import { businesses, evidence, inboundEmails, opportunities, outreachDrafts, pages, type DraftIssue, type DraftValidation } from "@/db/schema";
import { AiRefusalError, AiSpendLimitError, AiUnavailableError } from "@/lib/ai/client";
import { greetingFor } from "@/lib/ai/outreach";
import { getConfig } from "@/lib/config";
import { newId, nowIso } from "@/lib/ids";
import { NonRetryableError, type ProgressFn } from "@/lib/jobs/handlers";
import { enqueueJob, type JobRow } from "@/lib/jobs/queue";
import { sellerForBusiness } from "@/lib/offer-versions";
import { openCampaign } from "@/lib/outreach/campaigns";
import { companyNameFor } from "@/lib/outreach/company-name";
import { contentDigest } from "@/lib/outreach/decision";
import { batchPeers } from "@/lib/outreach/drafts";
import { contactBlockers, OUTBOUND_COMMITTED, recipientOf, sendBlockers } from "@/lib/outreach/eligibility";
import type { EvidenceItem } from "@/lib/outreach/evidence";
import { STEP, stepNoun } from "@/lib/outreach/steps";
import { hasBlock } from "@/lib/outreach/validate";
import { advanceStageIfBehind, logActivity } from "@/lib/pipeline/prospects";
import { evidenceThatHolds } from "@/lib/research/evidence-store";
import { FIRST_STEPS } from "@/lib/seller";
import { getSettings } from "@/lib/settings";
import { count as countUsage } from "@/lib/usage";
import { assertBusinessInWorkspace, businessIdsOf, draftInWorkspace, workspaceId } from "@/lib/workspace";
import { recordEvent } from "./events";
import { POLICY } from "./policy";
import { PASS_REASONS, type IdeaData, type PassReason } from "./types";
import { ideaPack, validateIdeaEmail, writeIdeaEmail, IDEA_WRITER_VERSION } from "./writer";

type Opportunity = typeof opportunities.$inferSelect;
export type IdeaResult = { ok: true; title: string } | { ok: false; error: string };

async function ideaInWorkspace(opportunityId: string): Promise<(Opportunity & { idea: IdeaData }) | null> {
  const db = await getDb();
  const row = await db.select().from(opportunities).where(and(eq(opportunities.id, opportunityId), eq(opportunities.workspaceId, await workspaceId()))).then(firstRow);
  return row && row.idea ? (row as Opportunity & { idea: IdeaData }) : null;
}

/** Use it, pass on it, watch it, or take the decision back. Free, and never starts paid work. */
export async function reviewIdea(opportunityId: string, decision: "select" | "pass" | "watch" | "undo", reason?: string | null): Promise<IdeaResult> {
  const opp = await ideaInWorkspace(opportunityId);
  if (!opp) return { ok: false, error: "That idea no longer exists; the business may have been researched again." };
  const db = await getDb();
  if (decision === "select" && !opp.idea.eligible) return { ok: false, error: "This idea did not hold up against the checks, so no email is written for it. You can watch it instead." };
  const committed = await db.select({ id: outreachDrafts.id }).from(outreachDrafts).where(and(eq(outreachDrafts.businessId, opp.businessId), eq(outreachDrafts.step, 0), inArray(outreachDrafts.status, OUTBOUND_COMMITTED))).limit(1).then(firstRow);
  if (committed && decision !== "watch") return { ok: false, error: "This business was already emailed: the idea it was written about stays as it is." };
  const cleanReason = decision === "pass" ? (reason && reason in PASS_REASONS ? reason : (reason ?? "").replace(/\s+/g, " ").trim().slice(0, 200) || null) : null;
  const status = decision === "select" ? "selected" : decision === "pass" ? "passed" : decision === "watch" ? "watch" : "pending";
  await batch((db) => [
    // One idea at a time per business and offer: choosing this one puts another chosen one back.
    ...(decision === "select" ? [db.update(opportunities).set({ reviewStatus: "pending", reviewedAt: nowIso() }).where(and(eq(opportunities.businessId, opp.businessId), eq(opportunities.reviewStatus, "selected"), ne(opportunities.id, opp.id)))] : []),
    db.update(opportunities).set({ reviewStatus: status, reviewReason: cleanReason, reviewedAt: nowIso() }).where(eq(opportunities.id, opp.id)),
    // An unsent email about an idea that is no longer the chosen one is withdrawn.
    ...(decision !== "select" ? [db.update(outreachDrafts).set({ status: "archived", updatedAt: nowIso() }).where(and(eq(outreachDrafts.opportunityId, opp.id), inArray(outreachDrafts.status, ["needs_review", "ready", "approved", "excluded"])))] : []),
  ]);
  const said = decision === "select" ? `You chose the idea “${opp.title}”.` : decision === "pass" ? `You passed on the idea “${opp.title}”${cleanReason ? ` (${PASS_REASONS[cleanReason as PassReason] ?? cleanReason})` : ""}.` : decision === "watch" ? `You are watching “${opp.title}”. Nothing is researched or written for it on its own.` : `Your decision on “${opp.title}” was taken back.`;
  await logActivity(opp.businessId, "note", said, { opportunityId: opp.id, decision, reason: cleanReason });
  if (decision !== "undo") await recordEvent(decision === "select" ? "idea_selected" : decision === "pass" ? "idea_passed" : "idea_watched", { businessId: opp.businessId, offerVersionId: opp.offerVersionId }, cleanReason ? { reason: cleanReason.slice(0, 40) } : {});
  return { ok: true, title: opp.title };
}

/**
 * Has the email for a chosen idea written. The one way an email is written in this flow: a person asked
 * for it, for an idea they chose. `feedback` asks for the same idea in other words ("Rewrite").
 */
export async function writeForIdea(opportunityId: string, opts: { step?: 0 | 1; feedback?: string | null } = {}): Promise<IdeaResult> {
  const opp = await ideaInWorkspace(opportunityId);
  if (!opp) return { ok: false, error: "That idea no longer exists; the business may have been researched again." };
  if (opp.reviewStatus !== "selected") return { ok: false, error: "Choose the idea first: an email is written only for an idea you chose." };
  if (!getConfig().ai.enabled) return { ok: false, error: "Writing emails needs a model key. Research and review work without it." };
  const step = opts.step ?? 0;
  await assertBusinessInWorkspace(opp.businessId);
  await enqueueJob("generate_outreach", { businessId: opp.businessId, step, feedback: opts.feedback ?? null, opportunityId: opp.id }, { idempotencyKey: `outreach:${opp.businessId}:${step}` });
  return { ok: true, title: opp.title };
}

/** The quotes an idea rests on, as they are on record now. Only those whose page version still says so. */
async function excerptsFor(businessId: string, ids: string[]): Promise<EvidenceItem[]> {
  if (!ids.length) return [];
  const db = await getDb();
  const holds = await evidenceThatHolds(businessId);
  const rows = await db.select({ id: evidence.id, quote: evidence.quote, url: pages.url }).from(evidence).innerJoin(pages, eq(pages.id, evidence.pageId)).where(and(eq(evidence.businessId, businessId), inArray(evidence.id, ids)));
  return rows.filter((r) => holds.has(r.id)).map((r, i) => ({ ref: `q${i + 1}`, label: "their words", text: r.quote, quote: r.quote, sourceUrl: r.url, evidenceId: r.id }));
}

/** The idea-first branch of `generate_outreach`: one email for the chosen idea, checked, never rewritten on its own. */
export async function writeIdeaDraft(job: JobRow, progress: ProgressFn, signal: AbortSignal): Promise<void> {
  const db = await getDb();
  const businessId = String(job.payload.businessId);
  const step = Number(job.payload.step ?? 0);
  if (step !== STEP.first && step !== STEP.followUp) throw new NonRetryableError(`The idea-first flow writes a first email and one follow-up; a ${stepNoun(step)} is not written.`);
  const biz = await db.select().from(businesses).where(and(eq(businesses.id, businessId), eq(businesses.workspaceId, await workspaceId()))).then(firstRow);
  if (!biz) throw new NonRetryableError(`Business ${businessId} not found`);
  if (!getConfig().ai.enabled) throw new NonRetryableError("Writing emails needs a model key (ANTHROPIC_API_KEY). Research and review work without it.");
  const opportunityId = (job.payload.opportunityId as string | null | undefined) ?? null;
  const opp = opportunityId ? await ideaInWorkspace(opportunityId) : null;
  // Asked again when the job runs: the choice may have been taken back while it waited.
  if (!opp || opp.businessId !== businessId || opp.reviewStatus !== "selected") throw new NonRetryableError("No idea is chosen for this business, so no email was written. Choose an idea first.");

  const committed = await db.select().from(outreachDrafts).where(and(eq(outreachDrafts.businessId, businessId), inArray(outreachDrafts.status, OUTBOUND_COMMITTED)));
  const first = committed.find((d) => d.step === STEP.first && d.status === "sent") ?? null;
  if (step === STEP.first && committed.some((d) => d.step === STEP.first)) throw new NonRetryableError("This business was already emailed; a second first email is never written");
  if (step === STEP.followUp) {
    if (!first) throw new NonRetryableError("A follow-up needs a first email that was sent");
    if (committed.some((d) => d.step === STEP.followUp)) throw new NonRetryableError("A follow-up was already sent to this business");
    // Any reply ends the sequence, whatever it says and whether or not it was read yet.
    if (await db.select({ id: inboundEmails.id }).from(inboundEmails).where(eq(inboundEmails.businessId, businessId)).limit(1).then(firstRow)) throw new NonRetryableError("They answered: no follow-up is written");
  }

  const settings = await getSettings();
  const { seller, offerVersionId } = await sellerForBusiness(biz, settings);
  if (opp.offerVersionId && opp.offerVersionId !== offerVersionId) throw new NonRetryableError("This idea was made for an earlier version of your offer. Research the business again to get ideas for the offer as it is now.");
  const excerpts = await excerptsFor(businessId, opp.idea.evidenceIds);
  if (excerpts.length < POLICY.minIndependentEvidence) throw new NonRetryableError("The quotes this idea rests on are no longer on record (the pages changed or were removed). Research the business again before writing.");
  const contrary = (await excerptsFor(businessId, opp.idea.contraryEvidenceIds)).map((e, i) => ({ ...e, ref: `c${i + 1}` }));
  const campaign = await openCampaign();
  const others = await batchPeers(campaign.id, businessId, step);
  const pageRows = await db.select({ text: pages.text, title: pages.title }).from(pages).where(eq(pages.businessId, businessId));
  const companyName = companyNameFor(biz.name, biz.website, pageRows.map((p) => p.text ?? ""), pageRows.map((p) => p.title ?? ""));
  const nextStep = opp.idea.possibleNextStep || (seller.firstStep ? FIRST_STEPS[seller.firstStep].label : "A few details by email");
  const feedback = (job.payload.feedback as string | null) ?? null;

  progress({ message: `Writing the ${stepNoun(step)}` });
  let out: Awaited<ReturnType<typeof writeIdeaEmail>>;
  try {
    out = await writeIdeaEmail({ business: { id: biz.id, name: companyName, city: biz.city, region: biz.region }, greeting: greetingFor(companyName), sender: { name: settings.senderName, company: settings.senderCompany, offer: seller.offer, result: seller.result, proof: seller.proof, nextStep, voiceSamples: settings.voiceSamples }, idea: { title: opp.title, data: opp.idea }, excerpts, contrary, step: step as 0 | 1, firstEmail: first ? { subject: first.subject ?? "", body: first.body } : null, others, feedback });
  } catch (err) {
    if (err instanceof AiSpendLimitError || err instanceof AiRefusalError || err instanceof AiUnavailableError) throw new NonRetryableError(err.message);
    throw err;
  }
  signal.throwIfAborted();
  if (out.abstained) {
    // No email is a full answer: said to the seller, with the reason, and nothing is put in the batch.
    await logActivity(businessId, "system", `No ${stepNoun(step)} was written for “${opp.title}”: ${out.reason} ($${out.costUsd.toFixed(3)})`, { opportunityId: opp.id, abstained: true });
    await db.update(businesses).set({ statusMessage: `No email written: ${out.reason}`.slice(0, 200), updatedAt: nowIso() }).where(eq(businesses.id, businessId));
    return;
  }

  const blockers = await contactBlockers(biz, settings);
  const issues: DraftIssue[] = [...out.validation.issues, ...blockers.map((message) => ({ severity: "block" as const, code: "recipient", message }))];
  const validation: DraftValidation = { ...out.validation, issues, passed: !hasBlock(issues) };
  const id = newId();
  await batch((db) => [
    db.update(outreachDrafts).set({ status: "archived", updatedAt: nowIso() }).where(and(eq(outreachDrafts.businessId, businessId), eq(outreachDrafts.step, step), inArray(outreachDrafts.status, ["needs_review", "ready", "approved", "excluded", "failed"]))),
    db.insert(outreachDrafts).values({ id, businessId, offerVersionId, opportunityId: opp.id, campaignId: campaign.id, step, style: "personal", channel: "email", toEmail: biz.email ?? null, subject: out.email.subject, body: out.email.body, claims: out.email.claims, warnings: issues.map((i) => i.message), validation, status: validation.passed ? "ready" : "needs_review", model: out.model, costUsd: out.costUsd, promptVersion: IDEA_WRITER_VERSION, inReplyTo: step > 0 ? (first?.messageId ?? null) : null }),
  ]);
  await countUsage("emails");
  await logActivity(businessId, "system", `${step === 0 ? "Email" : "Follow-up"} written for “${opp.title}” ($${out.costUsd.toFixed(3)}): ${validation.passed ? "all checks passed, ready for you to read" : `held: ${issues.filter((i) => i.severity === "block").map((i) => i.message).join(" ")}`}`, { draftId: id, opportunityId: opp.id });
  await recordEvent(validation.passed ? "draft_checked" : "draft_held", { businessId, offerVersionId, unit: `draft:${id}` });
  if (step === 0 && validation.passed) await advanceStageIfBehind(businessId, "ready_to_contact", "email written and checked");
}

/** The block an edited email carries until it is checked again. */
export const UNCHECKED: DraftIssue = { severity: "block", code: "unchecked", message: "Edited since the last check. Use “Check changes” before approving: what the email says has not been verified." };

/** Saves the seller's own text. Whatever it was before, it is not ready now: the checks ran on other words. */
export async function saveIdeaEdit(draftId: string, subject: string, body: string): Promise<{ ok: boolean; error?: string }> {
  const db = await getDb();
  const draft = await draftInWorkspace(draftId);
  if (!draft) return { ok: false, error: "Email not found" };
  if (!["needs_review", "ready", "approved", "excluded"].includes(draft.status)) return { ok: false, error: "This email was already handed to the mailbox and can no longer be edited" };
  const cleanSubject = draft.step === STEP.answer ? (draft.subject ?? "") : subject.trim();
  const cleanBody = body.replace(/\r/g, "").trim();
  if (!cleanBody) return { ok: false, error: "The email body is empty" };
  if (cleanSubject === (draft.subject ?? "") && cleanBody === draft.body) return { ok: true };
  const normalized = (s: string) => s.toLowerCase().replace(/\s+/g, " ");
  const claims = draft.claims.filter((c) => normalized(cleanBody).includes(normalized(c.text)));
  const validation: DraftValidation = { passed: false, issues: [UNCHECKED], checkedBy: null, checkedAt: nowIso() };
  // Approval is of exact words: it does not survive other words.
  await db.update(outreachDrafts).set({ subject: cleanSubject, body: cleanBody, claims, validation, warnings: [UNCHECKED.message], status: draft.status === "excluded" ? "excluded" : "needs_review", approvedBy: null, approvedDigest: null, editedByUser: true, updatedAt: nowIso() }).where(eq(outreachDrafts.id, draftId));
  await logActivity(draft.businessId, "note", "Email edited. It waits for “Check changes” before it can be approved.", { draftId });
  return { ok: true };
}

/** Freezes the text as it is and queues its check. The digest names exactly what will be checked. */
export async function requestCheck(draftId: string): Promise<{ ok: boolean; error?: string }> {
  const draft = await draftInWorkspace(draftId);
  if (!draft) return { ok: false, error: "Email not found" };
  if (!["needs_review", "ready"].includes(draft.status)) return { ok: false, error: `This email is ${draft.status} and cannot be checked` };
  if (!getConfig().ai.enabled) return { ok: false, error: "Checking needs a model key. The email stays held until it can be checked." };
  const digest = contentDigest(draft, draft.toEmail);
  await enqueueJob("check_draft", { draftId, digest }, { idempotencyKey: `check:${draftId}:${digest.slice(0, 16)}` });
  return { ok: true };
}

/** `check_draft`: checks the frozen text. If the email was edited meanwhile, the result is thrown away. */
export async function handleCheckDraft(job: JobRow, _progress: ProgressFn, signal: AbortSignal = new AbortController().signal): Promise<void> {
  const db = await getDb();
  const draftId = String(job.payload.draftId);
  const frozen = String(job.payload.digest);
  const draft = await draftInWorkspace(draftId);
  if (!draft) throw new NonRetryableError("Email not found");
  if (!["needs_review", "ready"].includes(draft.status)) return; // approved, sent or withdrawn meanwhile: nothing to check
  if (contentDigest(draft, draft.toEmail) !== frozen) return; // edited since: a newer check will be asked for
  const opp = draft.opportunityId ? await ideaInWorkspace(draft.opportunityId) : null;
  if (!opp) throw new NonRetryableError("The idea this email was written for is gone; research the business again.");
  const biz = (await db.select().from(businesses).where(eq(businesses.id, draft.businessId)).then(firstRow))!;
  const settings = await getSettings();
  const { seller } = await sellerForBusiness(biz, settings);
  const excerpts = await excerptsFor(draft.businessId, opp.idea.evidenceIds);
  const contrary = (await excerptsFor(draft.businessId, opp.idea.contraryEvidenceIds)).map((e, i) => ({ ...e, ref: `c${i + 1}` }));
  const nextStep = opp.idea.possibleNextStep || (seller.firstStep ? FIRST_STEPS[seller.firstStep].label : "");
  const sellerText = [seller.offer, seller.result, seller.proof, nextStep].filter(Boolean).join("\n");
  const pack = ideaPack(excerpts, contrary, sellerText, { title: opp.title, data: opp.idea });
  // The claims the writer listed, as far as the seller's text still holds them, with the refs of this pack.
  const byEvidence = new Map(excerpts.map((e) => [e.evidenceId, e.ref]));
  const claims = draft.claims.map((c) => ({ ...c, factKeys: [...new Set([...(c.evidenceIds ?? []).map((id) => byEvidence.get(id)).filter((r): r is string => Boolean(r)), ...c.factKeys.filter((k) => k === "seller" || k === "idea")])] }));
  const others = await batchPeers(draft.campaignId, draft.businessId, draft.step);
  const { validation, costUsd } = await validateIdeaEmail({ subject: draft.subject ?? "", body: draft.body, claims }, { pack, step: draft.step, others, senderSays: `${sellerText}\n${opp.idea.example.lines.join("\n")}`, businessId: draft.businessId });
  signal.throwIfAborted();
  const blockers = await sendBlockers(draft, biz, settings);
  const issues: DraftIssue[] = [...validation.issues, ...blockers.map((message) => ({ severity: "block" as const, code: "recipient", message }))];
  const passed = !hasBlock(issues);
  // Lands only on the words it read: the update names the subject and the body it checked.
  const landed = await db
    .update(outreachDrafts)
    .set({ validation: { ...validation, issues, passed }, warnings: issues.map((i) => i.message), status: passed ? "ready" : "needs_review", costUsd: Number(draft.costUsd) + costUsd, updatedAt: nowIso() })
    .where(and(eq(outreachDrafts.id, draftId), eq(outreachDrafts.body, draft.body), eq(outreachDrafts.subject, draft.subject ?? ""), inArray(outreachDrafts.status, ["needs_review", "ready"]), inArray(outreachDrafts.businessId, businessIdsOf(db, await workspaceId()))));
  if (!landed.rowCount) return;
  await logActivity(draft.businessId, "system", passed ? "Your changes were checked: everything the email says is supported." : `Your changes were checked and the email is held: ${issues.filter((i) => i.severity === "block").map((i) => i.message).join(" ")}`, { draftId });
  await recordEvent(passed ? "draft_checked" : "draft_held", { businessId: draft.businessId, offerVersionId: draft.offerVersionId, unit: `draft:${draftId}:${frozen.slice(0, 12)}` });
}

/** Approve in this flow: only what passed. What the email says about the recipient is not the seller's to wave through. */
export async function approveIdeaDraft(draftId: string): Promise<{ ok: boolean; error?: string }> {
  const db = await getDb();
  const draft = await draftInWorkspace(draftId);
  if (!draft) return { ok: false, error: "Email not found" };
  if (draft.status === "approved") return { ok: true };
  // An answer to a reply may wait for the seller for a reason that is no fault of its text ("needs you"):
  // it is approvable as long as nothing blocks it. Everything else must have passed its checks.
  const answerOk = draft.step === STEP.answer && ["ready", "needs_review"].includes(draft.status) && !hasBlock(draft.validation?.issues ?? []);
  if (!answerOk && (draft.status !== "ready" || !draft.validation?.passed)) {
    const why = (draft.validation?.issues ?? []).filter((i) => i.severity === "block").map((i) => i.message).join(" ");
    return { ok: false, error: why || "This email has not passed its checks, so it cannot be approved. Edit it and use “Check changes”." };
  }
  const biz = (await db.select().from(businesses).where(eq(businesses.id, draft.businessId)).then(firstRow))!;
  const blockers = await sendBlockers(draft, biz, await getSettings());
  if (blockers.length) return { ok: false, error: blockers.join(" ") };
  const to = recipientOf(draft, biz);
  const claimed = await db.update(outreachDrafts).set({ status: "approved", approvedBy: "operator", approvedDigest: contentDigest(draft, to), toEmail: to, updatedAt: nowIso() }).where(and(eq(outreachDrafts.id, draftId), eq(outreachDrafts.status, draft.status), eq(outreachDrafts.body, draft.body)));
  if (!claimed.rowCount) return { ok: false, error: "This email changed meanwhile" };
  await logActivity(draft.businessId, "system", "Email approved. Nothing is sent until you send it.", { draftId, by: "operator" });
  await recordEvent("draft_approved", { businessId: draft.businessId, offerVersionId: draft.offerVersionId, unit: `draft:${draftId}` });
  return { ok: true };
}
