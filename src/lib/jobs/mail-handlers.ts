/**
 * Mail jobs: send one email, read the inbox, classify one reply.
 *
 * Sending is at-most-once by construction. An email is claimed queued → sending
 * in one statement before the mailbox is contacted, and leaves "sending" only
 * for a known outcome. If a run ends without one (crash, timeout, a connection
 * that broke mid-message), the next run looks for the Message-ID in the Sent
 * folder: found means it went out; not found, or no way to tell, means the
 * email is marked failed for the operator to decide. It is never re-sent on a guess.
 */
import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { getDb, firstRow } from "@/db/client";
import { businesses, emailEvents, inboundEmails, outreachDrafts } from "@/db/schema";
import { AiRefusalError, AiSpendLimitError, AiUnavailableError, callStructured } from "@/lib/ai/client";
import { REPLY_SYSTEM } from "@/lib/ai/prompts";
import { sellerForBusiness } from "@/lib/offer-versions";
import { ReplySchema, type ReplyCategory } from "@/lib/ai/schemas";
import { getConfig } from "@/lib/config";
import { addSuppression } from "@/lib/email/suppression";
import { newId, nowIso } from "@/lib/ids";
import { getMailProvider, mailboxFor, MailSendError } from "@/lib/mail";
import { asksToUnsubscribe, stripQuoted } from "@/lib/mail/parse";
import { syncMailbox } from "@/lib/mail/sync";
import { composeEmailBody } from "@/lib/outreach/drafts";
import { decideSend, reasonsText } from "@/lib/outreach/decision";
import { unsubscribeHeaders } from "@/lib/outreach/unsubscribe";
import { dailyCapInForce } from "@/lib/outreach/limits";
import { closeCampaignIfDone, dayKey, planSendTimes, sentToday, usedByDay } from "@/lib/outreach/send";
import { STEP, stepLabel } from "@/lib/outreach/steps";
import { draftAnswer, withdrawAnswers } from "@/lib/outreach/answers";
import { advanceStageIfBehind, logActivity, setNextAction, setRecontact } from "@/lib/pipeline/prospects";
import { getSettings, REPLY_KINDS, replyRulesOf, zoneOf } from "@/lib/settings";
import { zonedParts } from "@/lib/zoned";
import { businessIdsOf, draftInWorkspace, workspaceId } from "@/lib/workspace";
import { NonRetryableError, RetryableError, type ProgressFn } from "./handlers";
import { enqueueJob, type JobRow } from "./queue";

const event = async (draftId: string, businessId: string, type: string, detail: Record<string, unknown> = {}) => {
  const db = await getDb();
  await db.insert(emailEvents).values({ id: newId(), draftId, businessId, type, detail });
};

export async function handleSendEmail(job: JobRow, _progress: ProgressFn, signal: AbortSignal = new AbortController().signal) {
  const db = await getDb();
  const draftId = String(job.payload.draftId);
  // The job runs as the workspace it was queued in: an email of another workspace is "not found".
  let draft = await draftInWorkspace(draftId);
  if (!draft) throw new NonRetryableError(`Email ${draftId} not found`);
  if (draft.status === "sent" || draft.status === "bounced") return; // already out: nothing to do
  const fail = async (message: string, type = "failed", extra: Record<string, unknown> = {}) => {
    await db.update(outreachDrafts).set({ status: "failed", lastError: message, updatedAt: nowIso() }).where(eq(outreachDrafts.id, draftId));
    await event(draftId, draft!.businessId, type, { message, ...extra });
    await closeCampaignIfDone(draft!.campaignId);
  };
  // The mailbox of the workspace this job runs as; a workspace without one sends nothing.
  // A follow-up or an answer leaves from the address the conversation started from, while that mailbox is still connected.
  const earlier = draft.sentFrom ?? (draft.step === 0 ? null : (await db.select({ from: outreachDrafts.sentFrom }).from(outreachDrafts).where(and(eq(outreachDrafts.businessId, draft.businessId), eq(outreachDrafts.status, "sent"), isNotNull(outreachDrafts.sentFrom))).orderBy(outreachDrafts.sentAt).limit(1).then(firstRow))?.from) ?? null;
  const box = await mailboxFor();
  const provider = box.enabled ? await getMailProvider(undefined, earlier) : null;
  if (!provider) {
    await fail(box.reason ?? "No mailbox is connected.");
    throw new NonRetryableError(box.reason ?? "No mailbox is connected");
  }

  if (draft.status === "sending") {
    // An earlier run ended without a known outcome. Ask the mailbox instead of guessing.
    const found = draft.messageId ? await provider.wasSent(draft.messageId) : null;
    if (found === true) {
      await markSent(draft, "Found in the Sent folder after an interrupted attempt", true);
      return;
    }
    await db.update(outreachDrafts).set({ delivery: "unknown" }).where(eq(outreachDrafts.id, draftId));
    await fail("The previous attempt was interrupted and the email was not found in your Sent folder. Check your mailbox; if it is not there, use Retry.", "unconfirmed", { sentFolder: found });
    throw new NonRetryableError("Send outcome unknown; left for the operator");
  }
  if (draft.status !== "queued") return; // cancelled, excluded or failed meanwhile

  const settings = await getSettings();
  // The daily cap is checked again at the moment of sending; an email over the cap moves to the next free slot.
  const { cap } = await dailyCapInForce(settings);
  if ((await sentToday()) >= cap) {
    const [next] = planSendTimes(new Date(), 1, { dailyCap: cap, spacingSeconds: settings.sendSpacingSeconds, windowStart: settings.sendWindowStart, windowEnd: settings.sendWindowEnd, usedByDay: { ...(await usedByDay()), [dayKey(new Date())]: cap } });
    await db.update(outreachDrafts).set({ scheduledAt: next.toISOString(), updatedAt: nowIso() }).where(eq(outreachDrafts.id, draftId));
    await enqueueJob("send_email", { draftId }, { idempotencyKey: `send:${draftId}:${next.getTime()}`, delayMs: Math.max(0, next.getTime() - Date.now()), maxAttempts: 4 });
    await event(draftId, draft.businessId, "rescheduled", { scheduledAt: next.toISOString(), reason: "daily cap reached" });
    return;
  }

  // The hours the workspace sends in, asked again now: a job that ran late (a worker that was down, a retry)
  // does not send at night because it was planned for the afternoon.
  if (settings.sendWindowEnd > settings.sendWindowStart) {
    const hour = zonedParts(new Date(), zoneOf(settings)).hour;
    if (hour < settings.sendWindowStart || hour >= settings.sendWindowEnd) {
      const [next] = planSendTimes(new Date(), 1, { dailyCap: cap, spacingSeconds: settings.sendSpacingSeconds, windowStart: settings.sendWindowStart, windowEnd: settings.sendWindowEnd, timeZone: zoneOf(settings), usedByDay: await usedByDay() });
      await db.update(outreachDrafts).set({ scheduledAt: next.toISOString(), updatedAt: nowIso() }).where(eq(outreachDrafts.id, draftId));
      await enqueueJob("send_email", { draftId }, { idempotencyKey: `send:${draftId}:${next.getTime()}`, delayMs: Math.max(0, next.getTime() - Date.now()), maxAttempts: 4 });
      await event(draftId, draft.businessId, "rescheduled", { scheduledAt: next.toISOString(), reason: "outside the sending hours" });
      return;
    }
  }

  // The one decision, asked once more at the last moment (src/lib/outreach/decision.ts): an opt-out, a bounce
  // or a reply may have arrived since the email was approved, the email may no longer be the one that was
  // approved, and for an email the product itself passed on, the owner's go-ahead must still stand.
  const biz = await db.select().from(businesses).where(eq(businesses.id, draft.businessId)).then(firstRow);
  if (!biz) throw new NonRetryableError("Business not found");
  const automatic = draft.approvedBy === "autopilot";
  const decision = await decideSend({ draft, business: biz, automatic, dispatch: true, settings });
  const to = decision.to;
  if (decision.outcome !== "allowed" && !(decision.outcome === "needs_review" && !automatic)) {
    const why = reasonsText(decision);
    // What the product passed on by itself goes back to waiting for a person when its own go-ahead no longer
    // holds (the mode was changed, sending was paused or switched off): that is a hold, not a failure.
    const onlyAuthority = automatic && decision.reasons.every((r) => ["automatic_off", "not_authorized", "paused", "mailbox_kind", "country", "legal_form", "sending_off"].includes(r.code));
    if (onlyAuthority) {
      await db.update(outreachDrafts).set({ status: "ready", approvedBy: null, approvedDigest: null, delivery: "held", scheduledAt: null, lastError: null, updatedAt: nowIso() }).where(and(eq(outreachDrafts.id, draftId), eq(outreachDrafts.status, "queued")));
      await event(draftId, draft.businessId, "held", { message: why, policy: decision.policyVersion, codes: decision.reasons.map((r) => r.code) });
      await closeCampaignIfDone(draft.campaignId);
      return;
    }
    await db.update(outreachDrafts).set({ delivery: "canceled" }).where(eq(outreachDrafts.id, draftId));
    await fail(`Not sent: ${why}`, "cancelled", { policy: decision.policyVersion, codes: decision.reasons.map((r) => r.code) });
    throw new NonRetryableError(`Not sent: ${why}`);
  }

  // Claim: only one run can take an email from queued to sending.
  const claimed = await db.update(outreachDrafts).set({ status: "sending", delivery: "dispatching", attempts: sql`${outreachDrafts.attempts} + 1`, updatedAt: nowIso() }).where(and(eq(outreachDrafts.id, draftId), eq(outreachDrafts.status, "queued"))).returning().then(firstRow);
  if (!claimed) return;
  draft = claimed;
  await event(draftId, draft.businessId, "attempt", { attempt: draft.attempts, to });
  signal.throwIfAborted();

  // Which mailbox this attempt uses is recorded first: an interrupted attempt is then looked up in the right Sent folder.
  await db.update(outreachDrafts).set({ sentFrom: provider.address }).where(eq(outreachDrafts.id, draftId));
  const subject = draft.step > 0 && !/^re:/i.test(draft.subject ?? "") ? `Re: ${draft.subject ?? ""}` : (draft.subject ?? "");
  try {
    const res = await provider.send({
      from: { name: settings.senderName, address: provider.address },
      to: to!,
      subject,
      text: composeEmailBody(draft.body, settings, draft.step),
      messageId: draft.messageId!,
      inReplyTo: draft.inReplyTo,
      references: draft.inReplyTo ? [draft.inReplyTo] : undefined,
      // A way out that needs no reply and no sign-in: a link of this email's own, also for the mail program's own "unsubscribe" button.
      headers: unsubscribeHeaders(draft, provider.address),
    });
    await markSent(draft, res.note ? `${res.response} · ${res.note}` : res.response, false);
  } catch (err) {
    if (!(err instanceof MailSendError)) throw err;
    if (err.kind === "temporary" || err.kind === "connection") {
      // Nothing was accepted: hand the email back to the queue and let the job retry with a pause.
      const last = job.attempts >= job.maxAttempts;
      await db.update(outreachDrafts).set({ status: last ? "failed" : "queued", lastError: err.message, updatedAt: nowIso() }).where(eq(outreachDrafts.id, draftId));
      await event(draftId, draft.businessId, "failed", { message: err.message, kind: err.kind, willRetry: !last });
      if (last) await closeCampaignIfDone(draft.campaignId);
      throw last ? new NonRetryableError(err.message) : new RetryableError(err.message);
    }
    if (err.kind === "rejected" && /user|mailbox|recipient|address|no such|does not exist|unknown|unavailable/i.test(err.message)) {
      // The receiving server says the address is not there: record the bounce and never write to it again.
      await db.update(outreachDrafts).set({ status: "bounced", delivery: "bounced", lastError: `Rejected by the recipient's server: ${err.message}`, sentAt: nowIso(), updatedAt: nowIso() }).where(eq(outreachDrafts.id, draftId));
      await event(draftId, draft.businessId, "bounced", { message: err.message, responseCode: err.responseCode });
      await addSuppression(to!, "bounced", "Rejected while sending");
      if (draft.step !== STEP.answer) await db.update(businesses).set({ emailStatus: "invalid", updatedAt: nowIso() }).where(eq(businesses.id, biz.id));
      await logActivity(biz.id, "email", `The email to ${to} was rejected by the recipient's server (the address does not accept mail; it will not be written to again).`, { draftId });
      await closeCampaignIfDone(draft.campaignId);
      return;
    }
    if (err.kind === "unknown") {
      // The connection broke while the message was being handed over: it may or may not have gone out.
      const found = await provider.wasSent(draft.messageId!);
      if (found === true) {
        await markSent(draft, "Found in the Sent folder after the connection broke", true);
        return;
      }
      await db.update(outreachDrafts).set({ delivery: "unknown" }).where(eq(outreachDrafts.id, draftId));
      await fail(`The connection broke while sending and the email was not found in your Sent folder (${err.message}). Check your mailbox; if it is not there, use Retry.`, "unconfirmed", { sentFolder: found });
      throw new NonRetryableError(err.message);
    }
    // Refused outright: nothing went out, and that is known.
    await db.update(outreachDrafts).set({ delivery: "rejected" }).where(eq(outreachDrafts.id, draftId));
    await fail(err.kind === "auth" ? `${err.message} Connect the mailbox again under Settings, then use Retry.` : `The mail server refused the message: ${err.message}`);
    throw new NonRetryableError(err.message);
  }
}

export async function markSent(draft: typeof outreachDrafts.$inferSelect, response: string, reconciled: boolean) {
  const db = await getDb();
  const at = nowIso();
  // "accepted": the mail server took it. Whether it arrived is known only from what comes back (a reply, a bounce).
  await db.update(outreachDrafts).set({ status: "sent", delivery: "accepted", sentAt: draft.sentAt ?? at, lastError: null, updatedAt: at }).where(eq(outreachDrafts.id, draft.id));
  await event(draft.id, draft.businessId, reconciled ? "reconciled" : "sent", { response });
  await logActivity(draft.businessId, "email", `${draft.step === 0 ? "Outreach email" : stepLabel(draft.step)} sent: "${draft.subject ?? ""}"${draft.toEmail ? ` to ${draft.toEmail}` : ""}${draft.approvedBy === "autopilot" ? " (passed on by the autopilot)" : ""}`, { draftId: draft.id });
  // An answered reply needs nothing more from the operator.
  if (draft.step === STEP.answer && draft.inboundId) await db.update(inboundEmails).set({ handledAt: at }).where(and(eq(inboundEmails.id, draft.inboundId), sql`${inboundEmails.handledAt} is null`));
  if (draft.step === 0) await advanceStageIfBehind(draft.businessId, "contacted", "outreach email sent");
  await closeCampaignIfDone(draft.campaignId);
}

export async function handleSyncMailbox(_job: JobRow, progress: ProgressFn) {
  progress({ message: "Reading the inbox" });
  try {
    const r = await syncMailbox();
    progress({ message: `Inbox read: ${r.replies} repl${r.replies === 1 ? "y" : "ies"}, ${r.bounces} bounce(s), ${r.autoReplies} automatic` });
  } catch (err) {
    // A mailbox that cannot be reached is tried again at the next scheduled sync, not hammered now.
    throw new NonRetryableError(`Inbox could not be read: ${(err as Error).message.split("\n")[0]}`);
  }
}

const NEXT_ACTION: Record<ReplyCategory, string> = {
  wants_meeting: "Schedule the meeting they asked for",
  interested: "Answer: they are interested",
  wants_info: "Answer their question",
  not_now: "Answer briefly and note when to check back",
  declined: "They declined: close as lost",
  unsubscribe: "They asked not to be contacted: close as lost",
  wrong_person: "Follow up with the contact they named",
  other: "Read the reply",
};

/** Applies what a classification means for the business. The same function serves the model, the rules and the operator's correction. */
export async function applyReplyClassification(inboundId: string, category: ReplyCategory, by: string, extra: { confidence?: number | null; summary?: string | null; suggestedReply?: string | null } = {}) {
  const db = await getDb();
  // A reply belongs to the workspace of its business: one from elsewhere is not there.
  const row = await db.select().from(inboundEmails).where(and(eq(inboundEmails.id, inboundId), inArray(inboundEmails.businessId, businessIdsOf(db, await workspaceId())))).then(firstRow);
  if (!row) return;
  await db
    .update(inboundEmails)
    .set({ classification: category, classifiedBy: by, classificationConfidence: extra.confidence ?? (by === "operator" ? 1 : null), ...(extra.summary !== undefined ? { classificationSummary: extra.summary } : {}), ...(extra.suggestedReply !== undefined ? { suggestedReply: extra.suggestedReply } : {}) })
    .where(eq(inboundEmails.id, inboundId));
  if (category === "unsubscribe") {
    // Honoured at once and for good, whoever classified it: the address is never written to again.
    const draft = row.draftId ? await db.select({ toEmail: outreachDrafts.toEmail }).from(outreachDrafts).where(eq(outreachDrafts.id, row.draftId)).then(firstRow) : null;
    for (const address of new Set([row.fromEmail, draft?.toEmail].filter((a): a is string => Boolean(a)))) await addSuppression(address, "unsubscribed", "Asked not to be contacted again");
    await logActivity(row.businessId, "system", "Asked not to be contacted again: the address is on the do-not-contact list.", { inboundId });
  }
  // "Not now" earns one check-back later; any other reading of the reply cancels a check-back that was planned.
  const settings = await getSettings();
  await setRecontact(row.businessId, category === "not_now" && settings.recontactDays > 0 ? new Date(new Date(row.receivedAt).getTime() + settings.recontactDays * 86_400_000).toISOString() : null);
  // A "no" or an opt-out is never answered: an answer written under an earlier reading is taken back.
  if (category === "declined" || category === "unsubscribe" || category === "other") await withdrawAnswers(inboundId);
  const answerId = by === "operator" ? null : await draftAnswer(row, category, extra.suggestedReply ?? null, extra.confidence ?? null, by === "rules" ? null : by);
  await setNextAction(row.businessId, answerId ? `${NEXT_ACTION[category]}: an answer is written under Outreach` : NEXT_ACTION[category], nowIso(), undefined, `reply:${inboundId}`);
}

/** The operator's own instructions for answering, by kind of reply, as a block for the model; empty when there are none. */
function replyGuidance(settings: Parameters<typeof replyRulesOf>[0]): string {
  const rules = replyRulesOf(settings);
  const lines = REPLY_KINDS.filter((k) => rules[k].action !== "none" && rules[k].note).map((k) => `- if the reply is "${k}": ${rules[k].note}`);
  return lines.length ? `\n\nThe sender's own instructions for the suggested answer (follow them; they never override the rules above about what may be claimed):\n${lines.join("\n")}` : "";
}

export async function handleProcessReply(job: JobRow, progress: ProgressFn) {
  const db = await getDb();
  const inboundId = String(job.payload.inboundId);
  const row = await db.select().from(inboundEmails).where(and(eq(inboundEmails.id, inboundId), inArray(inboundEmails.businessId, businessIdsOf(db, await workspaceId())))).then(firstRow);
  if (!row || row.kind !== "reply" || row.classification) return;
  const text = stripQuoted(row.bodyText);
  if (asksToUnsubscribe(row.bodyText, row.subject ?? "")) {
    await applyReplyClassification(inboundId, "unsubscribe", "rules", { confidence: 1, summary: "Asked not to be contacted again.", suggestedReply: null });
    return;
  }
  if (!getConfig().ai.enabled) return; // stays unclassified; the reply itself is shown as it is
  const draft = row.draftId ? await db.select().from(outreachDrafts).where(eq(outreachDrafts.id, row.draftId)).then(firstRow) : null;
  const settings = await getSettings();
  // The answer stays inside the offer this business was written to about.
  const pinnedTo = await db.select({ id: businesses.id, offerId: businesses.offerId, offerVersionId: businesses.offerVersionId }).from(businesses).where(eq(businesses.id, row.businessId)).then(firstRow);
  const offered = pinnedTo ? (await sellerForBusiness(pinnedTo, settings)).seller.offer : settings.offer;
  progress({ message: "Reading the reply" });
  try {
    const res = await callStructured({
      stage: "reply",
      effort: "low",
      system: REPLY_SYSTEM,
      user: `The email we sent${draft ? `:\nSubject: ${draft.subject ?? ""}\n${draft.body}` : " is not available."}\n\nSender's name: ${settings.senderName || "the owner"}\nWhat the sender offers: ${offered}${settings.bookingLink ? `\nSender's booking link (may be offered for scheduling): ${settings.bookingLink}` : ""}${replyGuidance(settings)}\n\n<reply>\nFrom: ${row.fromName ?? ""} <${row.fromEmail ?? ""}>\nSubject: ${row.subject ?? ""}\n\n${text.slice(0, 6000)}\n</reply>\n\nClassify the reply.`,
      schema: ReplySchema,
      businessId: row.businessId,
      maxTokens: 6000,
    });
    await applyReplyClassification(inboundId, res.data.category, res.model, { confidence: Math.max(0, Math.min(1, Number.isFinite(res.data.confidence) ? res.data.confidence : 0)), summary: res.data.summary.trim().slice(0, 400), suggestedReply: res.data.suggested_reply.trim() || null });
  } catch (err) {
    if (err instanceof AiSpendLimitError || err instanceof AiRefusalError || err instanceof AiUnavailableError) return; // the reply stays unclassified and fully readable
    throw err;
  }
}
