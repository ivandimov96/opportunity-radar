/**
 * May this email go out? One function answers, for every place that asks: the preview before a batch is
 * sent, approving, the autopilot, a retry, an answer to a reply, and the moment of sending itself (the
 * migration brief, Phase 7: "one server-side decision function ... allowed, blocked or needs_review with
 * reason codes and policy version"). What a screen shows or hides decides nothing.
 *
 *   allowed       every check that applies passed.
 *   needs_review  nothing forbids it, but the product will not decide on its own: a person may.
 *   blocked       it does not go out, whoever asks.
 *
 * `automatic`: the product itself is deciding to send (the autopilot). Then "needs_review" means no.
 * By hand, "needs_review" reasons are shown to the person, who decides.
 */
import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { firstRow, getDb } from "@/db/client";
import { businesses, inboundEmails, outreachDrafts } from "@/db/schema";
import { mailboxFor } from "@/lib/mail";
import { evidenceThatHolds } from "@/lib/research/evidence-store";
import { getSettings, missingSenderDetails, type AppSettings } from "@/lib/settings";
import { automaticAuthorization } from "./authorization";
import { autopilotPause } from "./autopilot-state";
import { automaticSendHold, recipientOf, sendBlockers } from "./eligibility";
import { POLICY_VERSION, automaticAllowedFrom, countryRule, deploymentSwitches, mailboxClassOf } from "./policy";
import { SEQUENCE_STEPS, STEP } from "./steps";

type Draft = typeof outreachDrafts.$inferSelect;
type Business = typeof businesses.$inferSelect;

export type ReasonCode =
  | "sending_off"
  | "automatic_off"
  | "not_authorized"
  | "paused"
  | "mailbox"
  | "mailbox_kind"
  | "sender_details"
  | "recipient"
  | "empty"
  | "checks"
  | "evidence"
  | "changed_since_approval"
  | "not_approved"
  | "answered"
  | "country"
  | "legal_form"
  | "no_message_id";
export interface Reason {
  code: ReasonCode;
  message: string;
  /** A person may go ahead despite it. */
  reviewable: boolean;
}
export interface SendDecision {
  outcome: "allowed" | "blocked" | "needs_review";
  reasons: Reason[];
  policyVersion: string;
  /** The address it would go to. */
  to: string | null;
  /** What exactly this decision is about: see `contentDigest`. */
  digest: string;
}

/**
 * The identity of what is being sent: who to, what it says, which step of which conversation, for which
 * version of the offer and resting on which evidence. An approval is of this; if any of it changes, the
 * approval is of something else.
 */
export function contentDigest(draft: Pick<Draft, "businessId" | "step" | "subject" | "body" | "offerVersionId" | "claims" | "inboundId">, to: string | null): string {
  const evidence = [...new Set((draft.claims ?? []).flatMap((c) => c.evidenceIds ?? []))].sort();
  return createHash("sha256").update(JSON.stringify([draft.businessId, draft.step, draft.inboundId ?? null, to, draft.subject ?? "", draft.body, draft.offerVersionId ?? null, evidence])).digest("hex");
}

export interface DecisionInput {
  draft: Draft;
  business: Business;
  /** The product itself is deciding (the autopilot), or a person is (approving, sending a batch, retrying). */
  automatic: boolean;
  /** The moment of sending: the email must be approved, and still be what was approved. */
  dispatch?: boolean;
  settings?: AppSettings;
  now?: Date;
}

export async function decideSend(input: DecisionInput): Promise<SendDecision> {
  const { draft, business, automatic } = input;
  const settings = input.settings ?? (await getSettings());
  const now = input.now ?? new Date();
  const reasons: Reason[] = [];
  const no = (code: ReasonCode, message: string) => reasons.push({ code, message, reviewable: false });
  const ask = (code: ReasonCode, message: string) => reasons.push({ code, message, reviewable: true });
  const to = recipientOf(draft, business);
  const digest = contentDigest(draft, to);

  // The deployment's own switches come first: no setting of a workspace overrides them.
  const switches = deploymentSwitches();
  if (!switches.sending) no("sending_off", "Sending is switched off for this deployment. Research and review go on; nothing leaves.");
  if (automatic && !switches.automatic) no("automatic_off", "Sending on its own is not switched on for this deployment.");

  // Who is sending, and from where.
  const box = await mailboxFor();
  if (!box.enabled) no("mailbox", box.reason ?? "No mailbox is connected.");
  for (const m of missingSenderDetails(settings)) no("sender_details", `Settings are missing ${m}.`);

  // Who it goes to: a valid address, not on the do-not-contact list, an allowed country, not written to already.
  for (const message of await sendBlockers(draft, business, settings)) no("recipient", message);
  if (!to) no("recipient", "No address to send to.");

  // What it says.
  if (!draft.body.trim() || !(draft.subject ?? "").trim()) no("empty", "The email has no subject or no text.");
  if (draft.validation && !draft.validation.passed && !draft.validation.overridden) {
    // A person may put their own judgment above a failed check; the product may not.
    if (automatic) no("checks", "The email has not passed its checks.");
    else ask("checks", "The email has not passed its checks.");
  }
  // What it rests on: every piece of evidence behind its claims must still say what it said.
  const cited = [...new Set((draft.claims ?? []).flatMap((c) => c.evidenceIds ?? []))];
  if (cited.length) {
    const holds = await evidenceThatHolds(draft.businessId);
    if (cited.some((id) => !holds.has(id))) (automatic ? no : ask)("evidence", "What this email says about the business rests on research that has changed or is gone. Research the business again, or read the email against their site yourself.");
  }
  // A follow-up is for someone who has not answered.
  if ((SEQUENCE_STEPS as readonly number[]).includes(draft.step)) {
    const db = await getDb();
    const answered = await db.select({ id: inboundEmails.id }).from(inboundEmails).where(and(eq(inboundEmails.businessId, business.id), eq(inboundEmails.kind, "reply"))).limit(1).then(firstRow);
    if (answered) no("answered", "They answered in the meantime: a follow-up is no longer the right email.");
  }

  // The approval, at the moment of sending: given, and for exactly this.
  if (input.dispatch) {
    if (!draft.messageId) no("no_message_id", "The email has no Message-ID.");
    if (draft.approvedDigest && draft.approvedDigest !== digest) no("changed_since_approval", "The email, its recipient or what it rests on changed after it was approved. Approve it again as it is now.");
  }

  // What only applies when nobody looks at the single email.
  if (automatic) {
    const authorization = await automaticAuthorization(now);
    if (settings.sendMode === "manual") no("not_authorized", "This workspace sends by hand.");
    else if (!authorization.ok) no("not_authorized", authorization.reason);
    const paused = await autopilotPause();
    if (paused) no("paused", paused.reason);
    const kind = mailboxClassOf(box.provider);
    if (box.enabled && !automaticAllowedFrom(kind)) no("mailbox_kind", `Emails are not sent on their own from a ${kind === "gmail" ? "Gmail" : kind === "microsoft" ? "Microsoft" : "personal"} mailbox: such a mailbox is for mail a person sends. You can still send each batch yourself.`);
    if (draft.step !== STEP.answer) {
      // An answer goes to someone who wrote to us; anything else is written unasked, and the rules for that differ by country.
      const rule = countryRule(business.country);
      if (rule.automatic !== "allowed") ask("country", `${business.country ? `Country ${business.country}` : "The country of this business is not known"}: ${rule.note}`);
      const hold = await automaticSendHold(business);
      if (hold) ask("legal_form", hold);
    }
  }

  const blocked = reasons.some((r) => !r.reviewable);
  // For the product itself there is no "a person may": what needs review does not go out on its own.
  const outcome: SendDecision["outcome"] = blocked ? "blocked" : reasons.length ? "needs_review" : "allowed";
  return { outcome, reasons, policyVersion: POLICY_VERSION, to, digest };
}

/** The reasons of a decision as one sentence for a person. */
export const reasonsText = (d: SendDecision) => d.reasons.map((r) => r.message).join(" ");
