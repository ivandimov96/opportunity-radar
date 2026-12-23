/**
 * The idea-first flow, through the real job queue and handlers, with the fictional world of
 * tests/fixtures/world.ts standing in for the map search, the website reader and the model.
 *
 * What these tests hold the flow to (docs/REDESIGN.md): nothing paid starts without a confirmed scope, a
 * search researches no more than its run allows, research ends in an idea to judge (or none) and never in
 * an email, an email is written only for an idea a person chose, and an edit takes readiness away until
 * the exact new text is checked.
 */
import { firstRow } from "@/db/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { _setSerperFetch } from "@/lib/discovery/google-maps";
import { ALDER_EMAIL, LISTINGS, SELLER, brain, calls, resetCalls, scrapeOf } from "../fixtures/world";

const scrapeCalls: string[] = [];
vi.mock("@/lib/research/firecrawl", async (importOriginal) => {
  const orig = await importOriginal<typeof import("@/lib/research/firecrawl")>();
  return { ...orig, scrapePage: vi.fn(async (url: string) => (scrapeCalls.push(url), scrapeOf(url))), mapSite: vi.fn(async () => ({ links: [], credits: 1 })) };
});
vi.mock("@/lib/research/robots", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/research/robots")>()), isAllowedByRobots: async () => true }));
vi.mock("@/lib/search", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/search")>()), webSearch: vi.fn(async () => []) }));
vi.mock("@/lib/ai/client", async (importOriginal) => {
  const orig = await importOriginal<typeof import("@/lib/ai/client")>();
  return { ...orig, callStructured: async (call: { system: string; user: string }) => ({ data: brain(call), model: "world-model", usage: { input: 10, output: 10, cacheRead: 0, cacheWrite: 0, costUsd: 0.001 } }) };
});

import { useTempDb, resetEnv } from "../helpers";
import { businesses, funnelEvents, investigations, jobs, opportunities, outreachDrafts, runAuthorizations, searches } from "@/db/schema";
import { newId } from "@/lib/ids";
import { enqueueJob } from "@/lib/jobs/queue";
import { drainQueue } from "@/lib/jobs/worker";
import { enqueueInvestigation, enqueueOutreach, tryInvestigation } from "@/lib/jobs/handlers";
import { runScheduler } from "@/lib/jobs/scheduler";
import { saveSettings, setFlow } from "@/lib/settings";
import { authorizeRun, cancelRun, getRun } from "@/lib/ideas/runs";
import { approveIdeaDraft, requestCheck, reviewIdea, saveIdeaEdit, writeForIdea } from "@/lib/ideas/drafts";
import { approveDraft, saveDraftEdit } from "@/lib/outreach/drafts";
import { snapshotOffer } from "@/lib/offer-versions";
import { getSettings } from "@/lib/settings";
import { clearRobotsCache } from "@/lib/research/robots";

type Db = Awaited<ReturnType<typeof useTempDb>>;
const byName = async (db: Db, name: string) => (await db.select().from(businesses).where(eq(businesses.name, name)).then(firstRow))!;

/** A search of Brooklyn under a confirmed run of `max` businesses, run to the end. */
async function searchUnderRun(db: Db, max: number | null) {
  const id = newId();
  const offerVersionId = await snapshotOffer(await getSettings(), null);
  await db.insert(searches).values({ id, offerVersionId, name: "Shade installers in Brooklyn", industry: "other", categoryQuery: "window shade installers", country: "US", region: "NY", city: "Brooklyn", maxResults: 10, providers: ["google_maps"], requireWebsite: false, autoInvestigate: true });
  const run = max === null ? null : await authorizeRun({ actorUserId: "u-test", kind: "search_sample", searchId: id, offerVersionId, maxResearch: max });
  await enqueueJob("discover_search", { searchId: id });
  await drainQueue();
  return { id, run };
}

describe("the idea-first flow", () => {
  let db: Db;
  beforeEach(async () => {
    resetEnv({ ANTHROPIC_API_KEY: "test-key", FIRECRAWL_API_KEY: "test", SERPER_API_KEY: "k-test", SERPER_MAX_PAGES: "1" });
    _setSerperFetch((async () => new Response(JSON.stringify({ ll: "@40.6782,-73.9442,13z", places: LISTINGS }), { status: 200, headers: { "content-type": "application/json" } })) as typeof fetch);
    db = await useTempDb();
    clearRobotsCache();
    resetCalls();
    scrapeCalls.length = 0;
    await saveSettings({ ...SELLER, targetKinds: [...SELLER.targetKinds] });
    await setFlow("ideas");
  });
  afterEach(() => _setSerperFetch(null));

  it("a form cannot switch the flow: the rollout is the product's", async () => {
    await saveSettings({ flow: "classic" } as never);
    expect((await getSettings()).flow).toBe("ideas");
  });

  it("researches what the run allows and ends in ideas to judge: one to review, one already offered, one without an email", async () => {
    const { run } = await searchUnderRun(db, 3);
    // Three places, three businesses researched; the fourth result is listed and left alone.
    expect((await getRun(run!.id))!).toMatchObject({ reserved: 3, done: 3, status: "finished" });
    expect((await byName(db, "Kings Shades")).status).toBe("new");

    const alder = await byName(db, "Alder Shade Co.");
    expect(alder.verdict).toBe("qualified");
    const alderIdeas = await db.select().from(opportunities).where(eq(opportunities.businessId, alder.id));
    // The model said the same idea twice: one is kept.
    expect(alderIdeas).toHaveLength(1);
    expect(alderIdeas[0]).toMatchObject({ reviewStatus: "pending", title: "Keep each window's photo beside its width" });
    expect(alderIdeas[0].idea).toMatchObject({ eligible: true, example: { inputs: expect.arrayContaining(["room", "width", "photo"]), hasSampleValues: true } });
    expect(alderIdeas[0].idea!.evidenceIds).toHaveLength(2);
    expect((await db.select().from(investigations).where(eq(investigations.businessId, alder.id)).then(firstRow))!.assessment).toMatchObject({ fit: "strong", evidence: "sufficient", route: "published", permission: "unknown", recommendation: "review_idea" });

    // Harbor asks for photos by email AND has the form: both quotes are kept, and nothing is pitched.
    const harbor = await byName(db, "Harbor Blinds");
    expect(harbor.verdict).toBe("not_a_fit");
    const harborIdea = (await db.select().from(opportunities).where(eq(opportunities.businessId, harbor.id)).then(firstRow))!;
    expect(harborIdea).toMatchObject({ reviewStatus: "passed", reviewReason: "rule:already_offered" });
    expect(harborIdea.idea!.contraryEvidenceIds).toHaveLength(1);
    expect((await db.select().from(investigations).where(eq(investigations.businessId, harbor.id)).then(firstRow))!.assessment).toMatchObject({ fit: "excluded", recommendation: "pass" });

    // Eastbank shows a relevant clue and no address: saved, fit unknown, no model call spent on it.
    const eastbank = await byName(db, "Eastbank Awnings");
    expect(eastbank).toMatchObject({ verdict: "no_contact", email: null });
    expect((await db.select().from(investigations).where(eq(investigations.businessId, eastbank.id)).then(firstRow))!.assessment).toMatchObject({ fit: "unknown", route: "missing", recommendation: "resolve" });
    expect(await db.select().from(opportunities).where(eq(opportunities.businessId, eastbank.id))).toHaveLength(0);

    expect(calls).toMatchObject({ research: 2, write: 0, check: 0 });
    // Research never ends in an email here.
    expect(await db.select().from(jobs).where(eq(jobs.type, "generate_outreach"))).toHaveLength(0);
    expect(await db.select().from(outreachDrafts)).toHaveLength(0);
    const events = (await db.select().from(funnelEvents)).map((e) => e.event).sort();
    expect(events).toEqual(expect.arrayContaining(["eligible_idea", "found", "no_email", "researched", "sufficient_evidence"]));
  });

  it("without a confirmed run nothing paid starts: not from a search, a list action, the scheduler or a restarted worker", async () => {
    await searchUnderRun(db, null);
    expect((await db.select().from(businesses)).length).toBe(4);
    expect(await tryInvestigation((await byName(db, "Alder Shade Co.")).id)).toMatch(/confirmed scope/);
    // The older settings say "research and write on your own": in this flow they start nothing.
    expect((await getSettings()).autoResearch).toBe(true);
    await runScheduler();
    await drainQueue();
    await runScheduler(new Date(Date.now() + 86_400_000));
    await drainQueue();
    expect(scrapeCalls).toHaveLength(0);
    expect(calls).toMatchObject({ research: 0, write: 0, check: 0 });
    expect(await db.select().from(jobs).where(eq(jobs.type, "investigate_business"))).toHaveLength(0);
  });

  it("the last place of a run goes to one of two requests, and a stopped run starts nothing more", async () => {
    await searchUnderRun(db, null);
    const [a, b] = [await byName(db, "Alder Shade Co."), await byName(db, "Harbor Blinds")];
    const run = await authorizeRun({ actorUserId: "u-test", kind: "single", maxResearch: 1 });
    const got = await Promise.all([tryInvestigation(a.id, "auto", { runId: run.id }), tryInvestigation(b.id, "auto", { runId: run.id })]);
    expect(got.filter((g) => g === null)).toHaveLength(1);
    expect(got.find((g) => g !== null)).toMatch(/all of them are used/);
    expect((await getRun(run.id))!.reserved).toBe(1);
    // Stopped before the worker got to it: the job ends without reading a page, and the place is given back.
    expect(await cancelRun(run.id)).toBe(true);
    await drainQueue();
    expect(scrapeCalls).toHaveLength(0);
    expect((await getRun(run.id))!).toMatchObject({ status: "cancelled", reserved: 0 });
    expect((await db.select().from(businesses).where(eq(businesses.status, "queued")))).toHaveLength(0);
    // The same click twice for the same business takes one place, not two.
    const again = await authorizeRun({ actorUserId: "u-test", kind: "single", maxResearch: 2 });
    await enqueueInvestigation(a.id, "auto", { runId: again.id });
    await enqueueInvestigation(a.id, "auto", { runId: again.id });
    expect((await getRun(again.id))!.reserved).toBe(1);
  });

  it("writes an email only for an idea a person chose, once, and approving it sends nothing", async () => {
    await searchUnderRun(db, 2);
    const alder = await byName(db, "Alder Shade Co.");
    const idea = (await db.select().from(opportunities).where(eq(opportunities.businessId, alder.id)).then(firstRow))!;
    // Not chosen yet: no way in writes anything.
    await expect(enqueueOutreach(alder.id)).rejects.toThrow(/choose an idea/i);
    expect(await writeForIdea(idea.id)).toMatchObject({ ok: false });
    await enqueueJob("generate_outreach", { businessId: alder.id, step: 0 });
    await drainQueue();
    expect(calls.write).toBe(0);
    // An idea the rules set aside cannot be chosen.
    const harborIdea = (await db.select().from(opportunities).where(eq(opportunities.businessId, (await byName(db, "Harbor Blinds")).id)).then(firstRow))!;
    expect(await reviewIdea(harborIdea.id, "select")).toMatchObject({ ok: false });

    expect(await reviewIdea(idea.id, "select")).toMatchObject({ ok: true });
    expect(calls.write).toBe(0); // choosing costs nothing
    expect(await writeForIdea(idea.id)).toMatchObject({ ok: true });
    await drainQueue();
    expect(calls).toMatchObject({ write: 1, check: 1 });
    const draft = (await db.select().from(outreachDrafts).where(eq(outreachDrafts.businessId, alder.id)).then(firstRow))!;
    expect(draft.validation?.issues.filter((i) => i.severity === "block")).toEqual([]);
    expect(draft).toMatchObject({ status: "ready", subject: ALDER_EMAIL.subject, opportunityId: idea.id, toEmail: "office@aldershade.example", promptVersion: "idea-email-1" });
    expect(draft.body).toContain(ALDER_EMAIL.fact);
    expect(draft.claims.find((c) => c.text === ALDER_EMAIL.fact)?.evidenceIds).toHaveLength(1);

    expect(await approveDraft(draft.id)).toMatchObject({ ok: true });
    expect((await db.select().from(outreachDrafts).where(eq(outreachDrafts.id, draft.id)).then(firstRow))!.status).toBe("approved");
    expect(await db.select().from(jobs).where(eq(jobs.type, "send_email"))).toHaveLength(0);
  });

  it("an edit takes readiness away until the exact new text is checked, and a person cannot approve through a factual block", async () => {
    await searchUnderRun(db, 1);
    const alder = await byName(db, "Alder Shade Co.");
    const idea = (await db.select().from(opportunities).where(eq(opportunities.businessId, alder.id)).then(firstRow))!;
    await reviewIdea(idea.id, "select");
    await writeForIdea(idea.id);
    await drainQueue();
    const draft = (await db.select().from(outreachDrafts).where(eq(outreachDrafts.businessId, alder.id)).then(firstRow))!;
    const read = async () => (await db.select().from(outreachDrafts).where(eq(outreachDrafts.id, draft.id)).then(firstRow))!;
    await approveDraft(draft.id);

    // Edited after approval: the approval is of other words, and is gone.
    const bad = `${draft.body}\n\nYou're probably losing leads.`;
    expect(await saveDraftEdit(draft.id, draft.subject!, bad)).toMatchObject({ ok: true });
    expect(await read()).toMatchObject({ status: "needs_review", approvedDigest: null });
    expect((await read()).validation?.issues[0].code).toBe("unchecked");
    expect(await approveDraft(draft.id)).toMatchObject({ ok: false });
    expect(calls.check).toBe(1); // typing costs nothing

    // Checked: a loss nobody observed is caught by the fixed rules, before a call is spent on the reader.
    expect(await requestCheck(draft.id)).toMatchObject({ ok: true });
    await drainQueue();
    expect(calls.check).toBe(1);
    expect((await read()).validation?.issues.some((i) => i.severity === "block" && i.code !== "unchecked")).toBe(true);
    expect(await approveIdeaDraft(draft.id)).toMatchObject({ ok: false });

    // What the fixed rules cannot see, the independent reader does: a need nobody stated. Held, with the reason.
    await saveIdeaEdit(draft.id, draft.subject!, `${draft.body}\n\nCustomers are struggling with this.`);
    await requestCheck(draft.id);
    await drainQueue();
    expect(calls.check).toBe(2);
    expect(await read()).toMatchObject({ status: "needs_review" });
    expect((await read()).validation?.issues.some((i) => i.code === "unsupported_statement" && /struggling/.test(i.message))).toBe(true);
    expect(await approveIdeaDraft(draft.id)).toMatchObject({ ok: false });

    // A check asked for one text never lands on another: edited again before the worker got to it.
    await saveIdeaEdit(draft.id, draft.subject!, draft.body);
    await requestCheck(draft.id);
    await saveIdeaEdit(draft.id, draft.subject!, `${draft.body}\n\nThanks.`);
    await drainQueue();
    expect((await read()).validation?.issues[0].code).toBe("unchecked");

    // The good text, checked: ready again, and approvable.
    await saveIdeaEdit(draft.id, draft.subject!, draft.body);
    await requestCheck(draft.id);
    await drainQueue();
    expect(await read()).toMatchObject({ status: "ready" });
    expect(await approveDraft(draft.id)).toMatchObject({ ok: true });
  });

  it("passing on an idea is recorded with its reason, withdraws its unsent email, and can be undone", async () => {
    await searchUnderRun(db, 1);
    const alder = await byName(db, "Alder Shade Co.");
    const idea = (await db.select().from(opportunities).where(eq(opportunities.businessId, alder.id)).then(firstRow))!;
    await reviewIdea(idea.id, "select");
    await writeForIdea(idea.id);
    await drainQueue();
    expect(await reviewIdea(idea.id, "pass", "wrong_timing")).toMatchObject({ ok: true });
    expect((await db.select().from(opportunities).where(eq(opportunities.id, idea.id)).then(firstRow))!).toMatchObject({ reviewStatus: "passed", reviewReason: "wrong_timing" });
    expect((await db.select().from(outreachDrafts).where(eq(outreachDrafts.businessId, alder.id)).then(firstRow))!.status).toBe("archived");
    await reviewIdea(idea.id, "undo");
    expect((await db.select().from(opportunities).where(eq(opportunities.id, idea.id)).then(firstRow))!.reviewStatus).toBe("pending");
    expect(await db.select().from(runAuthorizations).where(and(eq(runAuthorizations.status, "active")))).toHaveLength(0);
  });
});

describe("the idea-first flow: after the first email", () => {
  let db: Db;
  beforeEach(async () => {
    resetEnv({ ANTHROPIC_API_KEY: "test-key", FIRECRAWL_API_KEY: "test", SERPER_API_KEY: "k-test", SERPER_MAX_PAGES: "1", MAIL_PROVIDER: "fake", MAIL_USER: "nell@harbourforms.example" });
    _setSerperFetch((async () => new Response(JSON.stringify({ ll: "@40.6782,-73.9442,13z", places: LISTINGS }), { status: 200, headers: { "content-type": "application/json" } })) as typeof fetch);
    db = await useTempDb();
    clearRobotsCache();
    resetCalls();
    scrapeCalls.length = 0;
    await saveSettings({ ...SELLER, targetKinds: [...SELLER.targetKinds] });
    await setFlow("ideas");
  });
  afterEach(() => _setSerperFetch(null));

  it("writes no follow-up on its own, writes one when asked, and none at all once they answered", async () => {
    await searchUnderRun(db, 1);
    const alder = await byName(db, "Alder Shade Co.");
    const idea = (await db.select().from(opportunities).where(eq(opportunities.businessId, alder.id)).then(firstRow))!;
    await reviewIdea(idea.id, "select");
    await writeForIdea(idea.id);
    await drainQueue();
    const first = (await db.select().from(outreachDrafts).where(eq(outreachDrafts.businessId, alder.id)).then(firstRow))!;
    // Sent ten days ago (as the mailbox would have recorded it).
    const sentAt = new Date(Date.now() - 10 * 86_400_000).toISOString();
    await db.update(outreachDrafts).set({ status: "sent", sentAt, messageId: "<first@harbourforms.example>" }).where(eq(outreachDrafts.id, first.id));

    // The follow-up has long been due by the older settings. Nothing writes it: the scheduler starts no paid work here.
    resetCalls();
    await runScheduler();
    await drainQueue();
    expect(calls).toMatchObject({ write: 0, check: 0 });
    expect(await db.select().from(outreachDrafts).where(and(eq(outreachDrafts.businessId, alder.id), eq(outreachDrafts.step, 1)))).toHaveLength(0);

    // Asked for by a person: one follow-up, in the same thread, with something new in it.
    expect(await writeForIdea(idea.id, { step: 1 })).toMatchObject({ ok: true });
    await drainQueue();
    const followUp = (await db.select().from(outreachDrafts).where(and(eq(outreachDrafts.businessId, alder.id), eq(outreachDrafts.step, 1))).then(firstRow))!;
    expect(followUp).toMatchObject({ subject: first.subject, inReplyTo: "<first@harbourforms.example>" });
    expect(followUp.body).toContain("Kitchen 1");

    // They answer. From then on no follow-up is written, whoever asks and whatever the reply says.
    const { inboundEmails } = await import("@/db/schema");
    await db.update(outreachDrafts).set({ status: "archived" }).where(eq(outreachDrafts.id, followUp.id));
    await db.insert(inboundEmails).values({ id: newId(), businessId: alder.id, draftId: first.id, kind: "reply", fromEmail: "office@aldershade.example", subject: "Re: Window estimates", bodyText: "Sure, send the sketch. Does our email change?", receivedAt: new Date().toISOString(), messageId: "<reply-1@aldershade.example>", matchedBy: "in_reply_to" } as never);
    resetCalls();
    await writeForIdea(idea.id, { step: 1 });
    await drainQueue();
    expect(calls.write).toBe(0);
    expect(await db.select().from(outreachDrafts).where(and(eq(outreachDrafts.businessId, alder.id), eq(outreachDrafts.step, 1), eq(outreachDrafts.status, "ready")))).toHaveLength(0);
  });
});
