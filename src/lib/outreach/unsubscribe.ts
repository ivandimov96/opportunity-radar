/**
 * "Stop writing to me", without a reply and without an account: every email carries a link of its own.
 *
 * - The link holds a token, not an address: the email it belongs to, signed with the product's secret. It
 *   shows nothing about the recipient and cannot be made up or changed to another email.
 * - Opening the link changes nothing (mail programs and scanners open links by themselves). It shows a page
 *   with one button; pressing the button is what counts. The mail program's own "unsubscribe" button posts
 *   to the same address (RFC 8058) and counts too.
 * - It takes effect at once, in the workspace the email came from: the address goes on that workspace's
 *   do-not-contact list, and everything not yet sent to it is taken out.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { firstRow, getDb } from "@/db/client";
import { businesses, emailEvents, jobs, outreachDrafts } from "@/db/schema";
import { normalizeAddress } from "@/lib/email/address";
import { addSuppression } from "@/lib/email/suppression";
import { newId, nowIso } from "@/lib/ids";
import { logActivity } from "@/lib/pipeline/prospects";
import { getSettings } from "@/lib/settings";
import { runInWorkspace } from "@/lib/workspace";

const secret = () => process.env.AUTH_SECRET?.trim() || "development-only-secret-not-for-production";
const sign = (payload: string) => createHmac("sha256", secret()).update(`unsubscribe\n${payload}`).digest("base64url").slice(0, 32);
const ID = /^[A-Za-z0-9_-]{1,64}$/;

export function unsubscribeToken(workspaceId: string, draftId: string): string {
  const payload = `${workspaceId}.${draftId}`;
  return `${payload}.${sign(payload)}`;
}

/** The workspace and the email a token names, or null when it was not made here. */
export function readUnsubscribeToken(token: string): { workspaceId: string; draftId: string } | null {
  const parts = token.split(".");
  if (parts.length !== 3 || !ID.test(parts[0]) || !ID.test(parts[1])) return null;
  const [given, wanted] = [Buffer.from(parts[2]), Buffer.from(sign(`${parts[0]}.${parts[1]}`))];
  return given.length === wanted.length && timingSafeEqual(given, wanted) ? { workspaceId: parts[0], draftId: parts[1] } : null;
}

/** The public address of the product, when it has one (a link to this computer is of no use in someone's mailbox). */
const publicBase = (): string | null => {
  const base = process.env.APP_URL?.trim().replace(/\/+$/, "");
  return base && /^https:\/\//i.test(base) ? base : null;
};

export function unsubscribeUrl(draft: { id: string; workspaceId: string }): string | null {
  const base = publicBase();
  return base ? `${base}/u/${unsubscribeToken(draft.workspaceId, draft.id)}` : null;
}

/**
 * The headers a mail program reads to offer its own "unsubscribe": the link (with one-click posting) when the
 * product has a public address, and always the reply-by-email way.
 */
export function unsubscribeHeaders(draft: { id: string; workspaceId: string }, fromAddress: string): Record<string, string> {
  const mailto = `<mailto:${fromAddress}?subject=unsubscribe>`;
  const url = unsubscribeUrl(draft);
  return url ? { "List-Unsubscribe": `<${url}>, ${mailto}`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } : { "List-Unsubscribe": mailto };
}

/** Who the link's page says the emails came from: the sender's own name for themselves. Nothing about the recipient. */
export async function unsubscribeSender(token: string): Promise<string | null> {
  const t = readUnsubscribeToken(token);
  if (!t) return null;
  return runInWorkspace(t.workspaceId, async () => {
    const db = await getDb();
    if (!(await db.select({ id: outreachDrafts.id }).from(outreachDrafts).where(eq(outreachDrafts.id, t.draftId)).then(firstRow))) return null;
    const s = await getSettings();
    return s.senderCompany.trim() || s.senderName.trim() || "this sender";
  });
}

/**
 * Carries out an unsubscribe. Safe to repeat. Returns false for a token that was not made here or whose
 * email is gone.
 */
export async function unsubscribe(token: string): Promise<boolean> {
  const t = readUnsubscribeToken(token);
  if (!t) return false;
  return runInWorkspace(t.workspaceId, async () => {
    const db = await getDb();
    const draft = await db.select().from(outreachDrafts).where(eq(outreachDrafts.id, t.draftId)).then(firstRow);
    if (!draft) return false;
    const biz = await db.select({ email: businesses.email }).from(businesses).where(eq(businesses.id, draft.businessId)).then(firstRow);
    const address = normalizeAddress(draft.toEmail ?? biz?.email ?? null);
    if (!address) return false;
    await addSuppression(address, "unsubscribed", "Used the unsubscribe link");
    // Everything not yet out to that address, in every batch of this workspace, is taken out now.
    const pending = await db
      .select({ id: outreachDrafts.id, businessId: outreachDrafts.businessId, status: outreachDrafts.status })
      .from(outreachDrafts)
      .innerJoin(businesses, eq(businesses.id, outreachDrafts.businessId))
      .where(and(inArray(outreachDrafts.status, ["needs_review", "ready", "approved", "queued"]), eq(businesses.email, address)));
    const alsoByRecipient = await db.select({ id: outreachDrafts.id, businessId: outreachDrafts.businessId, status: outreachDrafts.status }).from(outreachDrafts).where(and(inArray(outreachDrafts.status, ["needs_review", "ready", "approved", "queued"]), eq(outreachDrafts.toEmail, address)));
    const seen = new Set<string>();
    for (const d of [...pending, ...alsoByRecipient]) {
      if (seen.has(d.id)) continue;
      seen.add(d.id);
      const res = await db.update(outreachDrafts).set({ status: "archived", delivery: "canceled", lastError: "They asked not to be written to.", updatedAt: nowIso() }).where(and(eq(outreachDrafts.id, d.id), eq(outreachDrafts.status, d.status)));
      if (!(res.rowCount ?? 0)) continue;
      if (d.status === "queued") await db.update(jobs).set({ status: "cancelled", finishedAt: nowIso() }).where(and(eq(jobs.type, "send_email"), eq(jobs.status, "queued"), sql`(${jobs.payload} ->> 'draftId') = ${d.id}`));
      await db.insert(emailEvents).values({ id: newId(), draftId: d.id, businessId: d.businessId, type: "cancelled", detail: { by: "unsubscribe link" } });
    }
    await db.insert(emailEvents).values({ id: newId(), draftId: draft.id, businessId: draft.businessId, type: "unsubscribed", detail: { by: "link" } });
    await logActivity(draft.businessId, "email", "They used the unsubscribe link: the address is on your do-not-contact list and nothing more is sent to it.", { draftId: draft.id });
    return true;
  });
}
