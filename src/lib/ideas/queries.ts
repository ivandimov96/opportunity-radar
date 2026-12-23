/**
 * What the screens of the idea-first flow read: the businesses of a run with where each stands, one business
 * with the quotes its ideas rest on, and what is waiting today. Every query is of the acting workspace only
 * (the database shows nothing else).
 */
import { and, desc, eq, gte, inArray, isNull, ne } from "drizzle-orm";
import { firstRow, getDb } from "@/db/client";
import { businesses, evidence, inboundEmails, investigations, jobs, opportunities, outreachDrafts, pages, prospects, searchResults, searches } from "@/db/schema";
import { businessIdsOf, workspaceId } from "@/lib/workspace";
import type { Assessment, IdeaData } from "./types";

export type IdeaRow = typeof opportunities.$inferSelect & { idea: IdeaData };
export interface ReviewItem {
  business: typeof businesses.$inferSelect;
  assessment: Assessment | null;
  ideas: IdeaRow[];
  draft: Pick<typeof outreachDrafts.$inferSelect, "id" | "status" | "subject" | "step"> | null;
  researching: boolean;
}

const RANK: Record<string, number> = { review_idea: 0, resolve: 1, watch: 2, pass: 3 };

/** The businesses of one search (or all of them), the ones worth a look first. */
export async function reviewList(searchId?: string | null): Promise<ReviewItem[]> {
  const db = await getDb();
  const ws = await workspaceId();
  const ids = searchId ? (await db.select({ id: searchResults.businessId }).from(searchResults).where(eq(searchResults.searchId, searchId))).map((r) => r.id) : null;
  if (ids && !ids.length) return [];
  const rows = await db.select().from(businesses).where(and(eq(businesses.workspaceId, ws), ids ? inArray(businesses.id, ids) : ne(businesses.status, "new"))).orderBy(desc(businesses.updatedAt)).limit(200);
  if (!rows.length) return [];
  const bizIds = rows.map((b) => b.id);
  const [opps, invs, drafts] = await Promise.all([
    db.select().from(opportunities).where(inArray(opportunities.businessId, bizIds)).orderBy(opportunities.rank),
    db.select({ businessId: investigations.businessId, assessment: investigations.assessment, startedAt: investigations.startedAt }).from(investigations).where(inArray(investigations.businessId, bizIds)).orderBy(desc(investigations.startedAt)),
    db.select({ id: outreachDrafts.id, businessId: outreachDrafts.businessId, status: outreachDrafts.status, subject: outreachDrafts.subject, step: outreachDrafts.step }).from(outreachDrafts).where(and(inArray(outreachDrafts.businessId, bizIds), ne(outreachDrafts.status, "archived"))).orderBy(desc(outreachDrafts.createdAt)),
  ]);
  const items = rows.map((business) => ({
    business,
    assessment: invs.find((i) => i.businessId === business.id)?.assessment ?? null,
    ideas: opps.filter((o): o is IdeaRow => o.businessId === business.id && Boolean(o.idea) && (!business.offerVersionId || o.offerVersionId === business.offerVersionId)),
    draft: drafts.find((d) => d.businessId === business.id) ?? null,
    researching: ["queued", "investigating"].includes(business.status),
  }));
  const place = (i: ReviewItem) => (i.researching ? -1 : (RANK[i.assessment?.recommendation ?? "pass"] ?? 4));
  return items.filter((i) => i.business.status !== "new" || searchId).sort((a, b) => place(a) - place(b) || a.business.name.localeCompare(b.business.name));
}

export interface Quote {
  id: string;
  quote: string;
  url: string;
  /** When the page was read. */
  readAt: string;
  title: string | null;
}

/** The quotes with their page and the day it was read, for the evidence ids of a business's ideas. */
export async function quotesFor(businessId: string, ids: string[]): Promise<Map<string, Quote>> {
  if (!ids.length) return new Map();
  const db = await getDb();
  const rows = await db.select({ id: evidence.id, quote: evidence.quote, url: pages.url, readAt: pages.fetchedAt, title: pages.title }).from(evidence).innerJoin(pages, eq(pages.id, evidence.pageId)).where(and(eq(evidence.businessId, businessId), inArray(evidence.id, [...new Set(ids)])));
  return new Map(rows.map((r) => [r.id, r]));
}

/** A search with its run, as the review screen shows it. */
export async function searchForReview(searchId: string) {
  const db = await getDb();
  const search = await db.select().from(searches).where(and(eq(searches.id, searchId), eq(searches.workspaceId, await workspaceId()))).then(firstRow);
  return search ?? null;
}

export interface TodayItem {
  kind: "reply" | "task" | "idea" | "draft";
  businessId: string;
  business: string;
  where: string | null;
  title: string;
  detail: string | null;
  href: string;
  action: string;
  at: string | null;
}

/** What is waiting, in the order it matters: people who wrote back, what was promised, ideas to judge, emails to decide. */
export async function todayItems(now = new Date()): Promise<TodayItem[]> {
  const db = await getDb();
  const ws = await workspaceId();
  const mine = businessIdsOf(db, ws);
  const endOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).toISOString();
  const [replies, tasks, ideas, drafts] = await Promise.all([
    db.select({ id: inboundEmails.id, businessId: inboundEmails.businessId, name: businesses.name, city: businesses.city, summary: inboundEmails.classificationSummary, subject: inboundEmails.subject, at: inboundEmails.receivedAt }).from(inboundEmails).innerJoin(businesses, eq(businesses.id, inboundEmails.businessId)).where(and(eq(inboundEmails.kind, "reply"), isNull(inboundEmails.handledAt), inArray(inboundEmails.businessId, mine))).orderBy(inboundEmails.receivedAt).limit(20),
    db.select({ businessId: prospects.businessId, name: businesses.name, city: businesses.city, action: prospects.nextAction, at: prospects.nextActionAt }).from(prospects).innerJoin(businesses, eq(businesses.id, prospects.businessId)).where(and(inArray(prospects.businessId, mine), gte(prospects.nextActionAt, "2000-01-01"))).orderBy(prospects.nextActionAt).limit(40),
    db.select({ id: opportunities.id, businessId: opportunities.businessId, name: businesses.name, city: businesses.city, title: opportunities.title, status: opportunities.reviewStatus, idea: opportunities.idea, at: opportunities.createdAt }).from(opportunities).innerJoin(businesses, eq(businesses.id, opportunities.businessId)).where(and(eq(businesses.workspaceId, ws), inArray(opportunities.reviewStatus, ["pending", "selected"]))).orderBy(desc(opportunities.createdAt)).limit(40),
    db.select({ id: outreachDrafts.id, businessId: outreachDrafts.businessId, name: businesses.name, city: businesses.city, subject: outreachDrafts.subject, status: outreachDrafts.status, at: outreachDrafts.updatedAt }).from(outreachDrafts).innerJoin(businesses, eq(businesses.id, outreachDrafts.businessId)).where(and(inArray(outreachDrafts.businessId, mine), inArray(outreachDrafts.status, ["ready", "needs_review", "approved", "failed"]))).orderBy(desc(outreachDrafts.updatedAt)).limit(40),
  ]);
  const withDraft = new Set(drafts.map((d) => d.businessId));
  const out: TodayItem[] = [];
  for (const r of replies) out.push({ kind: "reply", businessId: r.businessId, business: r.name, where: r.city, title: r.summary ?? r.subject ?? "They wrote back", detail: null, href: `/businesses/${r.businessId}?tab=conversation`, action: "Read and answer", at: r.at });
  for (const t of tasks) if (t.action && t.at && t.at < endOfToday) out.push({ kind: "task", businessId: t.businessId, business: t.name, where: t.city, title: t.action, detail: null, href: `/businesses/${t.businessId}`, action: "Open", at: t.at });
  for (const i of ideas) {
    if (!i.idea?.eligible || withDraft.has(i.businessId)) continue;
    out.push({ kind: "idea", businessId: i.businessId, business: i.name, where: i.city, title: i.title, detail: i.status === "selected" ? "Chosen. No email written yet." : null, href: `/ideas?b=${i.businessId}`, action: i.status === "selected" ? "Write the email" : "Review the idea", at: i.at });
  }
  for (const d of drafts) out.push({ kind: "draft", businessId: d.businessId, business: d.name, where: d.city, title: d.subject ?? "Email", detail: d.status === "ready" ? "Checked. Waiting for your decision." : d.status === "approved" ? "Approved. Not sent." : d.status === "failed" ? "Sending failed." : "Held: needs your edit.", href: `/outreach/${d.id}`, action: d.status === "approved" ? "Send or hold" : d.status === "ready" ? "Read and decide" : "Open", at: d.at });
  return out;
}

/** Is research still going for this search? */
export async function searchBusy(searchId: string): Promise<boolean> {
  const db = await getDb();
  const s = await db.select({ status: searches.status }).from(searches).where(eq(searches.id, searchId)).then(firstRow);
  if (s && ["queued", "running"].includes(s.status)) return true;
  const ids = (await db.select({ id: searchResults.businessId }).from(searchResults).where(eq(searchResults.searchId, searchId))).map((r) => r.id);
  if (!ids.length) return false;
  return Boolean(await db.select({ id: jobs.id }).from(jobs).where(and(eq(jobs.type, "investigate_business"), inArray(jobs.status, ["queued", "running"]))).limit(1).then(firstRow)) && Boolean(await db.select({ id: businesses.id }).from(businesses).where(and(inArray(businesses.id, ids), inArray(businesses.status, ["queued", "investigating"]))).limit(1).then(firstRow));
}

/** Is an email being written or checked right now for the acting workspace? (The page keeps itself up to date while it is.) */
export async function writingBusy(): Promise<boolean> {
  const db = await getDb();
  return Boolean(await db.select({ id: jobs.id }).from(jobs).where(and(eq(jobs.workspaceId, await workspaceId()), inArray(jobs.type, ["generate_outreach", "check_draft"]), inArray(jobs.status, ["queued", "running"]))).limit(1).then(firstRow));
}
