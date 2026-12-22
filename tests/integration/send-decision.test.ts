/**
 * May it go out? The one decision every send goes through, the owner's go-ahead for sending on its own, the
 * approval bound to exactly what was approved, an unknown outcome that is never sent twice, and the
 * unsubscribe link. Everything "sent" here goes to the in-memory mailbox.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { firstRow } from "@/db/client";
import { ownerDb, resetEnv, useTempDb } from "../helpers";
import { businesses, emailEvents, jobs, mailboxes, outreachDrafts, suppressions } from "@/db/schema";
import { newId } from "@/lib/ids";
import { drainQueue } from "@/lib/jobs/worker";
import { fakeMail, resetFakeMail } from "@/lib/mail/fake";
import { AUTHORIZATION_DAYS, authorizationLog, automaticAuthorization } from "@/lib/outreach/authorization";
import { autopilotStatus, runAutopilot, TRUST_MIN_MANUAL } from "@/lib/outreach/autopilot";
import { openCampaign } from "@/lib/outreach/campaigns";
import { contentDigest, decideSend } from "@/lib/outreach/decision";
import { approveDraft } from "@/lib/outreach/drafts";
import { POLICY_VERSION, countryRule, deploymentSwitches } from "@/lib/outreach/policy";
import { retryFailed, sendCampaign } from "@/lib/outreach/send";
import { readUnsubscribeToken, unsubscribe, unsubscribeHeaders, unsubscribeToken, unsubscribeUrl } from "@/lib/outreach/unsubscribe";
import { ensureProspect } from "@/lib/pipeline/prospects";
import { isSuppressed } from "@/lib/email/suppression";
import { saveSettings } from "@/lib/settings";
import { runInWorkspace } from "@/lib/workspace";
import { GET as openLink, POST as pressButton } from "@/app/u/[token]/route";

const BODY = "Hi team,\n\nI noticed that every replacement starts with a free in-home estimate.\n\nI'm Nell, and I build small booking pages for service firms. With one, a customer picks the time of that visit themselves, at any hour, and your office sees it at once.\n\nWould a short mock-up of a booking page be useful?";
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();

describe("the decision to send", () => {
  let db: Awaited<ReturnType<typeof useTempDb>>;
  let campaignId: string;
  const env = { MAIL_PROVIDER: "fake", MAIL_USER: "nell@harbour.example", AUTOMATIC_SENDING: "on" };
  const seed = async (name: string, email: string, status = "ready", extra: Partial<typeof outreachDrafts.$inferInsert> = {}, country: string | null = "US") => {
    const id = newId();
    await db.insert(businesses).values({ id, name, nameNormalized: name.toLowerCase(), industry: "home_services", firstProvider: "csv", country, status: "profiled", verdict: "qualified", email, emailStatus: "valid", emailSource: "site" });
    await ensureProspect(id, "ready_to_contact");
    const draftId = newId();
    await db.insert(outreachDrafts).values({ id: draftId, businessId: id, campaignId, step: 0, style: "personal", toEmail: email, subject: `Idea for ${name}`, body: `${BODY} (${name})`, claims: [], warnings: [], status, validation: { passed: true, issues: [], checkedAt: new Date().toISOString() }, updatedAt: daysAgo(2), ...extra });
    return { id, draftId };
  };
  const draft = async (id: string) => (await ownerDb().select().from(outreachDrafts).where(eq(outreachDrafts.id, id)).then(firstRow))!;
  const business = async (id: string) => (await ownerDb().select().from(businesses).where(eq(businesses.id, id)).then(firstRow))!;
  const decide = async (s: { id: string; draftId: string }, automatic: boolean, dispatch = false) => decideSend({ draft: await draft(s.draftId), business: await business(s.id), automatic, dispatch });
  const codes = (d: Awaited<ReturnType<typeof decideSend>>) => d.reasons.map((r) => r.code);
  const due = async () => ownerDb().update(jobs).set({ scheduledAt: new Date(Date.now() - 1000).toISOString() }).where(and(eq(jobs.type, "send_email"), eq(jobs.status, "queued")));
  /** The owner's own track record, so that sending on its own may start. */
  const trusted = async () => {
    for (let i = 0; i < TRUST_MIN_MANUAL; i++) await seed(`Past ${i}`, `p${i}@past${i}.example`, "sent", { messageId: `<past-${i}@harbour.example>`, sentAt: daysAgo(20), approvedBy: "operator" });
  };

  beforeEach(async () => {
    resetEnv(env);
    db = await useTempDb();
    resetFakeMail();
    await saveSettings({ senderName: "Nell Harbour", senderCompany: "Harbour Books", postalAddress: "1 Main St, Austin, TX 78701", sendWindowStart: 0, sendWindowEnd: 24, sendSpacingSeconds: 20, dailySendCap: 20 });
    campaignId = (await openCampaign()).id;
  });

  it("answers allowed, needs review or blocked, with reasons and the version of the rules", async () => {
    const a = await seed("Alpha Air", "office@alpha.example");
    expect(await decide(a, false)).toMatchObject({ outcome: "allowed", reasons: [], policyVersion: POLICY_VERSION, to: "office@alpha.example" });
    // On the do-not-contact list: nobody sends, however they ask.
    await ownerDb().insert(suppressions).values({ id: newId(), workspaceId: "ws-first", value: "office@alpha.example", kind: "email", reason: "unsubscribed" });
    for (const automatic of [false, true]) expect((await decide(a, automatic)).outcome).toBe("blocked");
    expect(codes(await decide(a, false))).toEqual(["recipient"]);
    // A failed check: a person may put their judgment above it, the product may not.
    const b = await seed("Bravo Air", "hello@bravo.example", "needs_review", { validation: { passed: false, issues: [{ severity: "block", code: "too_long", message: "x" }], checkedAt: new Date().toISOString() } });
    expect(await decide(b, false)).toMatchObject({ outcome: "needs_review", reasons: [{ code: "checks", reviewable: true }] });
  });

  it("lets the deployment switch sending off altogether, and keeps sending on its own off until it is switched on", async () => {
    const a = await seed("Alpha Air", "office@alpha.example");
    await saveSettings({ sendMode: "auto" });
    await trusted();
    // Sending on its own is off unless the deployment says otherwise, whatever the workspace chose.
    resetEnv({ MAIL_PROVIDER: "fake", MAIL_USER: "nell@harbour.example" });
    expect(deploymentSwitches()).toEqual({ sending: true, automatic: false });
    expect(codes(await decide(a, true))).toContain("automatic_off");
    expect((await autopilotStatus()).waitingFor).toMatch(/not switched on for this deployment/);
    expect(await runAutopilot()).toEqual({ approved: 0, queued: 0 });
    // By hand it still works.
    expect((await decide(a, false)).outcome).toBe("allowed");
    // The switch for everything: nothing leaves, by hand or otherwise.
    resetEnv({ ...env, SENDING: "off" });
    expect(deploymentSwitches()).toEqual({ sending: false, automatic: false });
    expect(codes(await decide(a, false))).toEqual(["sending_off"]);
    await approveDraft(a.draftId);
    await sendCampaign(campaignId);
    await due();
    await drainQueue(["send_email"]);
    expect(fakeMail().sent).toHaveLength(0);
    expect(await draft(a.draftId)).toMatchObject({ status: "failed", delivery: "canceled" });
  });

  it("needs the owner's own word for sending on its own, dated and with an end, and takes it back with the setting", async () => {
    const a = await seed("Alpha Air", "office@alpha.example");
    await trusted();
    // A setting that says "auto" without the word behind it (left from another time, written around the form) is not a go-ahead.
    await ownerDb().execute(`insert into settings (workspace_id, key, value, updated_at) values ('ws-first', 'sendMode', '"auto"'::jsonb, now()) on conflict (workspace_id, key) do update set value = excluded.value`);
    expect(await automaticAuthorization()).toMatchObject({ ok: false });
    expect(codes(await decide(a, true))).toContain("not_authorized");
    expect(await runAutopilot()).toEqual({ approved: 0, queued: 0 });

    // Chosen in Settings by the owner: recorded with who, when, the mode, the daily limit and its end.
    await saveSettings({ sendMode: "manual" }, "user-olga");
    await saveSettings({ sendMode: "auto" }, "user-olga");
    const given = await automaticAuthorization();
    if (!given.ok) throw new Error(given.reason);
    expect(given.record).toMatchObject({ by: "user-olga", mode: "auto", dailyLimit: 20 });
    expect(Math.round((new Date(given.record.expiresAt).getTime() - new Date(given.record.at).getTime()) / 86_400_000)).toBe(AUTHORIZATION_DAYS);
    expect((await decide(a, true)).outcome).toBe("allowed");
    // It runs out; then nothing goes out on its own until it is given again.
    const later = new Date(Date.now() + (AUTHORIZATION_DAYS + 1) * 86_400_000);
    expect(await automaticAuthorization(later)).toMatchObject({ ok: false, reason: expect.stringMatching(/has run out after 90 days/) });
    // Going back to sending by hand takes it back, and both are in the workspace's record.
    await saveSettings({ sendMode: "manual" }, "user-olga");
    expect(await automaticAuthorization()).toMatchObject({ ok: false });
    expect((await authorizationLog()).map((e) => e.what)).toEqual(["given", "revoked"]);
  });

  it("does not send on its own from a personal mailbox, nor to a country whose rules are not known, and leaves both to a person", async () => {
    await saveSettings({ sendMode: "auto" });
    await trusted();
    const known = await seed("Alpha Air", "office@alpha.example");
    const elsewhere = await seed("Bravo Luft", "hallo@bravo.example", "ready", {}, "DE");
    const nowhere = await seed("Charlie Air", "c@charlie.example", "ready", {}, null);
    expect((await decide(known, true)).outcome).toBe("allowed");
    for (const s of [elsewhere, nowhere]) {
      expect(await decide(s, true)).toMatchObject({ outcome: "needs_review", reasons: [{ code: "country", reviewable: true }] });
      expect((await decide(s, false)).outcome).toBe("allowed");
    }
    expect(countryRule("xx").automatic).toBe("review");
    expect(await runAutopilot()).toEqual({ approved: 1, queued: 1 });
    expect([(await draft(elsewhere.draftId)).status, (await draft(nowhere.draftId)).status]).toEqual(["ready", "ready"]);

    // The same workspace with a Gmail mailbox as the one it sends from: by hand yes, on its own no.
    await ownerDb().update(mailboxes).set({ provider: "gmail" });
    const d = await decide(known, true);
    expect(d.outcome).toBe("blocked");
    expect(codes(d)).toContain("mailbox_kind");
    expect((await autopilotStatus()).waitingFor).toMatch(/not sent on their own from a Gmail mailbox/);
  });

  it("sends only what was approved: an email whose recipient changed afterwards does not go out", async () => {
    const a = await seed("Alpha Air", "office@alpha.example");
    expect((await approveDraft(a.draftId)).ok).toBe(true);
    const approved = await draft(a.draftId);
    expect(approved.approvedDigest).toBe(contentDigest(approved, "office@alpha.example"));
    await sendCampaign(campaignId);
    // After approval and before it leaves, the address on record is changed.
    await ownerDb().update(businesses).set({ email: "someone.else@alpha.example" }).where(eq(businesses.id, a.id));
    await due();
    await drainQueue(["send_email"]);
    expect(fakeMail().sent).toHaveLength(0);
    const after = await draft(a.draftId);
    expect(after).toMatchObject({ status: "failed", delivery: "canceled" });
    expect(after.lastError).toMatch(/changed after it was approved/);
    const reasons = (await ownerDb().select().from(emailEvents).where(eq(emailEvents.draftId, a.draftId))).find((e) => e.type === "cancelled")!.detail as { policy: string; codes: string[] };
    expect(reasons).toMatchObject({ policy: POLICY_VERSION, codes: ["changed_since_approval"] });
  });

  it("takes back what it passed on by itself when its go-ahead no longer stands at the moment of sending", async () => {
    await saveSettings({ sendMode: "auto" });
    await trusted();
    const a = await seed("Alpha Air", "office@alpha.example");
    expect(await runAutopilot()).toEqual({ approved: 1, queued: 1 });
    // The owner goes back to sending by hand before the email has left.
    await saveSettings({ sendMode: "manual" });
    await due();
    await drainQueue(["send_email"]);
    expect(fakeMail().sent).toHaveLength(0);
    // Held for a person, not failed: nothing is wrong with the email.
    expect(await draft(a.draftId)).toMatchObject({ status: "ready", delivery: "held", approvedBy: null });
  });

  it("allows one email per business and step to be on its way or out, whatever queued it", async () => {
    const a = await seed("Alpha Air", "office@alpha.example", "sent", { messageId: "<one@harbour.example>", sentAt: daysAgo(1) });
    await expect(db.insert(outreachDrafts).values({ id: newId(), businessId: a.id, campaignId, step: 0, style: "personal", toEmail: "office@alpha.example", subject: "Again", body: BODY, claims: [], warnings: [], status: "queued" })).rejects.toThrow();
    // Another step of the same conversation is another email.
    await db.insert(outreachDrafts).values({ id: newId(), businessId: a.id, campaignId, step: 1, style: "personal", toEmail: "office@alpha.example", subject: "Follow-up", body: BODY, claims: [], warnings: [], status: "queued" });
  });

  it("looks in the Sent folder before trying a failed email again, and sends nothing when it is there", async () => {
    const a = await seed("Alpha Air", "office@alpha.example");
    await approveDraft(a.draftId);
    await sendCampaign(campaignId);
    await due();
    // The mail server takes the message and the connection breaks before it says so; the Sent folder cannot be read just then.
    fakeMail().crashAfterAccept = true;
    fakeMail().sentFolderAvailable = false;
    await drainQueue(["send_email"]);
    expect(fakeMail().sent).toHaveLength(1);
    expect(await draft(a.draftId)).toMatchObject({ status: "failed", delivery: "unknown" });
    // "Retry": the mailbox is asked first. It is there: marked sent, nothing sent a second time.
    fakeMail().sentFolderAvailable = true;
    expect(await retryFailed(a.draftId)).toBe("sent");
    await drainQueue(["send_email"]);
    expect(fakeMail().sent).toHaveLength(1);
    expect(await draft(a.draftId)).toMatchObject({ status: "sent", delivery: "accepted" });
    // An email that really did not go out is sent on retry, once.
    const b = await seed("Bravo Air", "hello@bravo.example", "failed", { messageId: "<never-sent@harbour.example>", attempts: 1, delivery: "unknown", sentFrom: "nell@harbour.example", approvedBy: "operator" });
    expect(await retryFailed(b.draftId)).toBe("queued");
    await drainQueue(["send_email"]);
    expect(fakeMail().sent.map((m) => m.to)).toEqual(["office@alpha.example", "hello@bravo.example"]);
  });
});

describe("the unsubscribe link", () => {
  let db: Awaited<ReturnType<typeof useTempDb>>;
  const A = "ws-harbour";
  const B = "ws-meadow";
  const seedIn = (ws: string, email: string, statuses: string[]) =>
    runInWorkspace(ws, async () => {
      await saveSettings({ senderName: "Nell Harbour", senderCompany: "Harbour Books" });
      const campaignId = (await openCampaign()).id;
      const ids: string[] = [];
      for (const [i, status] of statuses.entries()) {
        const biz = newId();
        await db.insert(businesses).values({ id: biz, name: `Co ${i}`, nameNormalized: `co ${i}`, industry: "generic", firstProvider: "csv", country: "GB", email });
        const id = newId();
        await db.insert(outreachDrafts).values({ id, businessId: biz, campaignId, step: 0, style: "personal", toEmail: email, subject: "Hello", body: BODY, claims: [], warnings: [], status, ...(status === "sent" ? { messageId: `<${id}@x.example>`, sentAt: daysAgo(3) } : {}) });
        ids.push(id);
      }
      return ids;
    });
  const statusOf = async (id: string) => (await ownerDb().select().from(outreachDrafts).where(eq(outreachDrafts.id, id)).then(firstRow))!.status;

  beforeEach(async () => {
    resetEnv({ MAIL_PROVIDER: "fake", APP_URL: "https://app.radar.example", AUTH_SECRET: "a-long-secret-for-the-tests-only" });
    db = await useTempDb();
  });

  it("is a signed token that names an email and shows nothing about the recipient", async () => {
    const token = unsubscribeToken(A, "draft-1");
    expect(readUnsubscribeToken(token)).toEqual({ workspaceId: A, draftId: "draft-1" });
    expect(token).not.toMatch(/@|example/);
    // Changed to another email, another workspace, or made up: not one of ours.
    expect(readUnsubscribeToken(token.replace("draft-1", "draft-2"))).toBeNull();
    expect(readUnsubscribeToken(token.replace(A, B))).toBeNull();
    expect(readUnsubscribeToken("a.b.c")).toBeNull();
    expect(readUnsubscribeToken("")).toBeNull();
    // In an email: the link for the mail program's own button (one click), and the reply-by-email way beside it.
    expect(unsubscribeUrl({ id: "draft-1", workspaceId: A })).toBe(`https://app.radar.example/u/${token}`);
    expect(unsubscribeHeaders({ id: "draft-1", workspaceId: A }, "nell@harbour.example")).toEqual({ "List-Unsubscribe": `<https://app.radar.example/u/${token}>, <mailto:nell@harbour.example?subject=unsubscribe>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" });
    // Without a public address of its own the product offers only the reply-by-email way.
    resetEnv({ MAIL_PROVIDER: "fake" });
    expect(unsubscribeHeaders({ id: "draft-1", workspaceId: A }, "nell@harbour.example")).toEqual({ "List-Unsubscribe": "<mailto:nell@harbour.example?subject=unsubscribe>" });
  });

  it("changes nothing when it is opened, and takes effect at once when the button is pressed", async () => {
    const [sent, waiting, queued] = await seedIn(A, "pat@fernhill.example", ["sent", "ready", "approved"]);
    const [theirs] = await seedIn(B, "pat@fernhill.example", ["ready"]);
    const token = unsubscribeToken(A, sent);
    const ctx = { params: Promise.resolve({ token }) };
    // A mail scanner opening the link: a page with a button, and nothing else happens.
    const opened = await openLink(new Request(`https://app.radar.example/u/${token}`), ctx);
    const html = await opened.text();
    expect(opened.status).toBe(200);
    expect(html).toContain("Harbour Books will not write to this address again");
    expect(html).not.toContain("pat@fernhill.example");
    expect(await runInWorkspace(A, () => isSuppressed("pat@fernhill.example"))).toBe(false);
    expect(await statusOf(waiting)).toBe("ready");

    // The button (or the mail program's own one-click): on the list, and everything not yet out is taken out.
    const pressed = await pressButton(new Request(`https://app.radar.example/u/${token}`, { method: "POST" }), ctx);
    expect(pressed.status).toBe(200);
    expect(await runInWorkspace(A, () => isSuppressed("pat@fernhill.example"))).toBe(true);
    expect([await statusOf(sent), await statusOf(waiting), await statusOf(queued)]).toEqual(["sent", "archived", "archived"]);
    // It is that workspace's list: another sender's dealings with the same address are their own.
    expect(await runInWorkspace(B, () => isSuppressed("pat@fernhill.example"))).toBe(false);
    expect(await statusOf(theirs)).toBe("ready");
    // Pressed again, or by a second program: the same result, no error.
    expect(await unsubscribe(token)).toBe(true);
    expect((await ownerDb().select().from(suppressions)).length).toBe(1);
  });

  it("answers a link that was not made here with a plain page, and does nothing", async () => {
    const res = await pressButton(new Request("https://app.radar.example/u/x.y.z", { method: "POST" }), { params: Promise.resolve({ token: "x.y.z" }) });
    expect(res.status).toBe(404);
    expect(await ownerDb().select().from(suppressions)).toEqual([]);
    const gone = unsubscribeToken(A, "no-such-email");
    expect((await openLink(new Request(`https://app.radar.example/u/${gone}`), { params: Promise.resolve({ token: gone }) })).status).toBe(404);
  });
});
