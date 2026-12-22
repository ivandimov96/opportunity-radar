/**
 * Sending a batch. "Send approved" does not blast: it checks every recipient
 * once more, then queues one job per email at paced times inside the sending
 * hours and the daily cap. Each email gets its Message-ID here, before the
 * first attempt, so a retry can never produce a second, different message.
 * A batch, its emails and the daily count are the acting workspace's own: a
 * batch or email id from another workspace is "not found".
 */
import { randomUUID } from "node:crypto";
import { and, eq, gte, inArray, isNotNull, sql } from "drizzle-orm";
import { getDb, firstRow } from "@/db/client";
import { businesses, campaigns, emailEvents, jobs, outreachDrafts } from "@/db/schema";
import { emailDomain } from "@/lib/email/address";
import { newId, nowIso } from "@/lib/ids";
import { enqueueJob } from "@/lib/jobs/queue";
import { getSettings, missingSenderDetails, zoneOf, type AppSettings } from "@/lib/settings";
import { HOST_ZONE, zonedDayKey, zonedParts, zonedStartOfDay } from "@/lib/zoned";
import { getMailProvider, mailboxFor } from "@/lib/mail";
import { businessIdsOf, workspaceId } from "@/lib/workspace";
import { campaignInWorkspace, openCampaign, type Campaign } from "./campaigns";
import { recipientOf, sendBlockers } from "./eligibility";
import { dailyCapInForce, type DailyCap } from "./limits";
import { pauseAutopilot } from "./autopilot-state";

export type Draft = typeof outreachDrafts.$inferSelect;
type Business = typeof businesses.$inferSelect;

/** The day a moment falls on, as the workspace's clock has it (the host's clock when no zone is given). */
export const dayKey = (d: Date, zone: string = HOST_ZONE()) => zonedDayKey(d, zone);

export interface SendPlanOptions {
  dailyCap: number;
  spacingSeconds: number;
  /** Hours between which sending may happen, by the clock of `timeZone`; equal values = any time. */
  windowStart: number;
  windowEnd: number;
  /** The time zone the hours and the days are read in (an IANA name); the host's clock when absent. */
  timeZone?: string;
  /** Emails already sent or queued, per local day (dayKey). */
  usedByDay?: Record<string, number>;
  /** Multiplier on the spacing for send i (default: random 0.75-1.25, so sends do not tick like a machine). */
  jitter?: (i: number) => number;
}

/** The pause between two emails in words, exactly as set: "50 seconds", "2 minutes", "1 min 30 s". */
export function spacingLabel(seconds: number): string {
  if (seconds < 60) return `${seconds} seconds`;
  const m = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return rest ? `${m} min ${rest} s` : `${m} minute${m === 1 ? "" : "s"}`;
}

/** When each of `n` emails goes out: paced, inside the sending hours, never more than the daily cap on any day. */
export function planSendTimes(now: Date, n: number, o: SendPlanOptions): Date[] {
  const used: Record<string, number> = { ...(o.usedByDay ?? {}) };
  const windowed = o.windowEnd > o.windowStart;
  const zone = o.timeZone || HOST_ZONE();
  const hourIn = (d: Date) => zonedParts(d, zone).hour;
  const startOfDay = (d: Date, addDays: number) => zonedStartOfDay(d, zone, addDays, windowed ? o.windowStart : 0);
  const out: Date[] = [];
  let t = new Date(now);
  for (let i = 0; i < n; i++) {
    for (let guard = 0; guard < 400; guard++) {
      if (windowed && hourIn(t) < o.windowStart) t = startOfDay(t, 0);
      else if (windowed && hourIn(t) >= o.windowEnd) t = startOfDay(t, 1);
      else if ((used[dayKey(t, zone)] ?? 0) >= o.dailyCap) t = startOfDay(t, 1);
      else break;
    }
    out.push(new Date(t));
    used[dayKey(t, zone)] = (used[dayKey(t, zone)] ?? 0) + 1;
    t = new Date(t.getTime() + Math.round(o.spacingSeconds * 1000 * (o.jitter ? o.jitter(i) : 0.75 + Math.random() * 0.5)));
  }
  return out;
}

/** Emails of the acting workspace already sent or queued per local day, from today on. */
export async function usedByDay(now = new Date()): Promise<Record<string, number>> {
  const db = await getDb();
  const mine = businessIdsOf(db, await workspaceId());
  const zone = zoneOf(await getSettings());
  const since = zonedStartOfDay(now, zone).toISOString();
  const rows = await db
    .select({ status: outreachDrafts.status, sentAt: outreachDrafts.sentAt, scheduledAt: outreachDrafts.scheduledAt })
    .from(outreachDrafts)
    .where(and(inArray(outreachDrafts.businessId, mine), inArray(outreachDrafts.status, ["sent", "bounced", "queued", "sending"]), sql`coalesce(${outreachDrafts.sentAt}, ${outreachDrafts.scheduledAt}) >= ${since}`));
  const out: Record<string, number> = {};
  for (const r of rows) {
    const at = r.sentAt ?? r.scheduledAt;
    if (at) out[dayKey(new Date(at), zone)] = (out[dayKey(new Date(at), zone)] ?? 0) + 1;
  }
  return out;
}

export function makeMessageId(fromAddress: string): string {
  return `<${randomUUID()}@${emailDomain(fromAddress) || "localhost"}>`;
}

export interface Preflight {
  campaign: Campaign;
  mailbox: { ok: boolean; reason: string | null; address: string | null };
  /** What the sender still has to fill in under Settings. */
  senderMissing: string[];
  sendable: { draft: Draft; business: Business }[];
  /** Approved emails that will NOT go out, with the reason. */
  blocked: { draft: Draft; business: Business; reasons: string[] }[];
  counts: { approved: number; ready: number; needsReview: number; excluded: number };
  /** The daily limit in force (lower than the setting while the mailbox is warming up under autopilot). */
  dailyCap: DailyCap;
  /** When the sendable emails would go out if sent now. */
  plan: { firstAt: string; lastAt: string; perDay: [string, number][] } | null;
  canSend: boolean;
  /** Why nothing can be sent, in one sentence; null when sending is possible. */
  problem: string | null;
}

/** Everything "Send approved" would do, without doing it. The same function decides what is actually queued. */
export async function sendPreflight(campaignId: string, now = new Date()): Promise<Preflight | null> {
  const db = await getDb();
  const campaign = await campaignInWorkspace(campaignId);
  if (!campaign) return null;
  const settings = await getSettings();
  const rows = await db.select({ draft: outreachDrafts, business: businesses }).from(outreachDrafts).innerJoin(businesses, eq(businesses.id, outreachDrafts.businessId)).where(and(eq(businesses.workspaceId, campaign.workspaceId), eq(outreachDrafts.campaignId, campaignId), inArray(outreachDrafts.status, ["needs_review", "ready", "approved", "excluded"]))).orderBy(outreachDrafts.createdAt);
  const counts = { approved: 0, ready: 0, needsReview: 0, excluded: 0 };
  const sendable: Preflight["sendable"] = [];
  const blocked: Preflight["blocked"] = [];
  const seen = new Map<string, string>();
  for (const r of rows) {
    if (r.draft.status === "ready") counts.ready++;
    else if (r.draft.status === "needs_review") counts.needsReview++;
    else if (r.draft.status === "excluded") counts.excluded++;
    if (r.draft.status !== "approved") continue;
    counts.approved++;
    const reasons = await sendBlockers(r.draft, r.business, settings);
    const email = recipientOf(r.draft, r.business);
    if (email && seen.has(email)) reasons.push(`${email} is already a recipient in this batch (${seen.get(email)}).`);
    if (!r.draft.body.trim() || !(r.draft.subject ?? "").trim()) reasons.push("The email has no subject or no text.");
    if (r.draft.validation && !r.draft.validation.passed && !r.draft.validation.overridden) reasons.push("The email has not passed its checks.");
    if (reasons.length) blocked.push({ ...r, reasons });
    else {
      sendable.push(r);
      if (email) seen.set(email, r.business.name);
    }
  }
  const senderMissing = missingSenderDetails(settings);
  // The mailbox as this workspace has it: a workspace without one gets "no mailbox connected yet" here and nothing is queued.
  const box = await mailboxFor();
  const mailbox = { ok: box.enabled, reason: box.reason, address: box.address };
  let plan: Preflight["plan"] = null;
  const dailyCap = await dailyCapInForce(settings, now);
  if (sendable.length) {
    const times = planSendTimes(now, sendable.length, { ...planOptions(settings, dailyCap.cap), usedByDay: await usedByDay(now), jitter: () => 1 });
    const perDay = new Map<string, number>();
    for (const t of times) perDay.set(dayKey(t, zoneOf(settings)), (perDay.get(dayKey(t, zoneOf(settings))) ?? 0) + 1);
    plan = { firstAt: times[0].toISOString(), lastAt: times[times.length - 1].toISOString(), perDay: [...perDay.entries()] };
  }
  const problem = campaign.status !== "open" ? "This batch was already sent." : !mailbox.ok ? (mailbox.reason ?? "No mailbox is connected.") : senderMissing.length ? `Before sending, add ${senderMissing.join(", ")} under Settings.` : !sendable.length ? (counts.approved ? "None of the approved emails can be sent (see the reasons below)." : "No email is approved yet.") : null;
  return { campaign, mailbox, senderMissing, sendable, blocked, counts, dailyCap, plan, canSend: problem === null, problem };
}

const planOptions = (s: AppSettings, dailyCap: number) => ({ dailyCap, spacingSeconds: s.sendSpacingSeconds, windowStart: s.sendWindowStart, windowEnd: s.sendWindowEnd, timeZone: zoneOf(s) });

/** Queues every sendable approved email of the batch at its planned time and closes the batch. Safe to call twice. */
export async function sendCampaign(campaignId: string, now = new Date()): Promise<{ ok: boolean; error?: string; queued: number; skipped: number; firstAt?: string; lastAt?: string }> {
  const pre = await sendPreflight(campaignId, now);
  if (!pre) return { ok: false, error: "Batch not found", queued: 0, skipped: 0 };
  if (!pre.canSend) return { ok: false, error: pre.problem ?? "Nothing to send", queued: 0, skipped: pre.blocked.length };
  const db = await getDb();
  const settings = await getSettings();
  const times = planSendTimes(now, pre.sendable.length, { ...planOptions(settings, pre.dailyCap.cap), usedByDay: await usedByDay(now) });
  let queued = 0;
  for (const [i, { draft, business }] of pre.sendable.entries()) {
    const at = times[i];
    const messageId = draft.messageId ?? makeMessageId(pre.mailbox.address!);
    // Claim approved → queued in one statement: a second click (or a second tab) finds nothing left to queue.
    const claimed = await db.update(outreachDrafts).set({ status: "queued", delivery: "pending", scheduledAt: at.toISOString(), messageId, toEmail: recipientOf(draft, business), lastError: null, updatedAt: nowIso() }).where(and(eq(outreachDrafts.id, draft.id), eq(outreachDrafts.status, "approved")));
    if (!claimed.rowCount) continue;
    await db.insert(emailEvents).values({ id: newId(), draftId: draft.id, businessId: business.id, type: "queued", detail: { scheduledAt: at.toISOString(), to: recipientOf(draft, business) } });
    await enqueueJob("send_email", { draftId: draft.id }, { idempotencyKey: `send:${draft.id}`, delayMs: Math.max(0, at.getTime() - Date.now()), maxAttempts: 4 });
    queued++;
  }
  if (queued) {
    await db.update(campaigns).set({ status: "sending", sentAt: nowIso() }).where(and(eq(campaigns.id, campaignId), eq(campaigns.status, "open")));
    await carryOverUnsent(campaignId);
  }
  return { ok: true, queued, skipped: pre.blocked.length, firstAt: times[0]?.toISOString(), lastAt: times[times.length - 1]?.toISOString() };
}

/** Emails of a closed batch that were not sent (not approved, excluded, blocked) move on to the open batch. */
async function carryOverUnsent(campaignId: string) {
  if (!(await campaignInWorkspace(campaignId))) return;
  const db = await getDb();
  // Only this workspace's emails move on: the next batch is this workspace's, and nobody else's email belongs in it.
  const left = await db.select({ id: outreachDrafts.id }).from(outreachDrafts).where(and(eq(outreachDrafts.campaignId, campaignId), inArray(outreachDrafts.businessId, businessIdsOf(db, await workspaceId())), inArray(outreachDrafts.status, ["needs_review", "ready", "approved", "excluded"])));
  if (!left.length) return;
  const next = await openCampaign();
  await db.update(outreachDrafts).set({ campaignId: next.id }).where(inArray(outreachDrafts.id, left.map((d) => d.id)));
}

/** A batch is done when nothing of it is queued or being sent any more. */
export async function closeCampaignIfDone(campaignId: string | null) {
  const campaign = await campaignInWorkspace(campaignId);
  if (!campaign) return;
  const db = await getDb();
  const pending = await db.select({ id: outreachDrafts.id }).from(outreachDrafts).where(and(eq(outreachDrafts.campaignId, campaign.id), inArray(outreachDrafts.status, ["queued", "sending"]))).limit(1).then(firstRow);
  if (pending) return;
  await db.update(campaigns).set({ status: "sent" }).where(and(eq(campaigns.id, campaign.id), eq(campaigns.status, "sending")));
}

/** Stops what has not gone out yet: queued emails return to "approved" in the open batch. Emails already sent stay sent. */
export async function cancelQueued(campaignId: string): Promise<number> {
  if (!(await campaignInWorkspace(campaignId))) return 0;
  const db = await getDb();
  const ws = await workspaceId();
  const queued = await db.select().from(outreachDrafts).where(and(eq(outreachDrafts.campaignId, campaignId), eq(outreachDrafts.status, "queued"), inArray(outreachDrafts.businessId, businessIdsOf(db, ws))));
  let n = 0;
  for (const d of queued) {
    const res = await db.update(outreachDrafts).set({ status: "approved", scheduledAt: null, updatedAt: nowIso() }).where(and(eq(outreachDrafts.id, d.id), eq(outreachDrafts.status, "queued")));
    if (!(res.rowCount ?? 0)) continue;
    await db.update(jobs).set({ status: "cancelled", finishedAt: nowIso() }).where(and(eq(jobs.workspaceId, ws), eq(jobs.type, "send_email"), eq(jobs.status, "queued"), sql`(${jobs.payload} ->> 'draftId') = ${d.id}`));
    await db.insert(emailEvents).values({ id: newId(), draftId: d.id, businessId: d.businessId, type: "cancelled", detail: { by: "operator" } });
    n++;
  }
  await carryOverUnsent(campaignId);
  await closeCampaignIfDone(campaignId);
  // Stop means stop: with the autopilot on, the emails just taken back would be queued again within the minute.
  if (n && (await getSettings()).sendMode !== "manual") await pauseAutopilot("You stopped a batch that was going out. Nothing is sent on its own until you resume.");
  return n;
}

/**
 * Try a failed email again. Before anything is sent a second time, the mailbox it was handed to is asked
 * whether it went out after all (its Sent folder, by the email's own Message-ID): a failure that was really
 * an unknown outcome must not become a second copy in someone's inbox. Found there, it is marked sent and
 * nothing is sent. Returns what happened, or false when the email cannot be retried.
 */
export async function retryFailed(draftId: string): Promise<"queued" | "sent" | false> {
  const db = await getDb();
  const mine = inArray(outreachDrafts.businessId, businessIdsOf(db, await workspaceId()));
  const draft = await db.select().from(outreachDrafts).where(and(eq(outreachDrafts.id, draftId), eq(outreachDrafts.status, "failed"), isNotNull(outreachDrafts.messageId), mine)).then(firstRow);
  if (!draft) return false;
  if (draft.attempts > 0) {
    const provider = await getMailProvider(undefined, draft.sentFrom);
    const found = provider ? await provider.wasSent(draft.messageId!).catch(() => null) : null;
    if (found === true) {
      const { markSent } = await import("@/lib/jobs/mail-handlers");
      await markSent(draft, "Found in the Sent folder when a retry was asked for", true);
      return "sent";
    }
  }
  const res = await db.update(outreachDrafts).set({ status: "queued", delivery: "pending", scheduledAt: nowIso(), lastError: null, updatedAt: nowIso() }).where(and(eq(outreachDrafts.id, draftId), eq(outreachDrafts.status, "failed"))).returning({ businessId: outreachDrafts.businessId }).then(firstRow);
  if (!res) return false;
  await db.insert(emailEvents).values({ id: newId(), draftId, businessId: res.businessId, type: "queued", detail: { retry: true } });
  await enqueueJob("send_email", { draftId }, { idempotencyKey: `send:${draftId}`, maxAttempts: 4 });
  return "queued";
}

/** Emails the acting workspace sent today (local day): the number the daily cap is compared with. */
export async function sentToday(now = new Date()): Promise<number> {
  const db = await getDb();
  const since = zonedStartOfDay(now, zoneOf(await getSettings())).toISOString();
  const row = await db.select({ n: sql<number>`count(*)` }).from(outreachDrafts).where(and(inArray(outreachDrafts.businessId, businessIdsOf(db, await workspaceId())), inArray(outreachDrafts.status, ["sent", "bounced"]), gte(outreachDrafts.sentAt, since))).then(firstRow);
  return Number(row?.n ?? 0);
}
