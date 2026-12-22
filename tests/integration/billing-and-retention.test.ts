/**
 * Billing events (switched off by default; mock events only, no provider is contacted) and how long what was
 * read from websites is kept.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { firstRow } from "@/db/client";
import { ownerDb, resetEnv, useTempDb } from "../helpers";
import { billingEvents, businesses, evidence, investigations, observations, pages, workspaces } from "@/db/schema";
import { POST as webhook } from "@/app/api/billing/webhook/route";
import { applyBillingEvent, billingEnabled, signatureFor, signatureValid, type BillingEvent } from "@/lib/billing";
import { newId } from "@/lib/ids";
import { EXTRACTION_VERSION, locateQuote, textDigest } from "@/lib/research/evidence";
import { evidenceThatHolds } from "@/lib/research/evidence-store";
import { sweepOldResearch } from "@/lib/research/retention";
import { runInWorkspace } from "@/lib/workspace";

const A = "ws-harbour";
const B = "ws-meadow";
const SECRET = "whsec_a-webhook-secret-for-tests-only";
const planOfWs = async (ws: string) => (await ownerDb().select().from(workspaces).where(eq(workspaces.id, ws)).then(firstRow))!.plan;
const subscription = (id: string, created: number, over: Partial<BillingEvent["data"]["object"]> = {}, type = "customer.subscription.updated"): BillingEvent => ({ id, type, created, data: { object: { customer: "cus_harbour", status: "active", metadata: { plan: "growth" }, ...over } } });

describe("billing events", () => {
  beforeEach(async () => {
    resetEnv({ BILLING: "stripe", STRIPE_WEBHOOK_SECRET: SECRET });
    await useTempDb();
    await ownerDb().update(workspaces).set({ billingCustomerId: "cus_harbour" }).where(eq(workspaces.id, A));
  });
  const post = (body: string, header: string | null) => webhook(new Request("https://app.radar.example/api/billing/webhook", { method: "POST", body, headers: header ? { "stripe-signature": header } : {} }));

  it("does not exist while billing is switched off, and a plan set by hand still limits use", async () => {
    resetEnv({});
    expect(billingEnabled()).toBe(false);
    const body = JSON.stringify(subscription("evt_1", 1_800_000_000));
    expect((await post(body, signatureFor(body, SECRET))).status).toBe(404);
    expect(await planOfWs(A)).toBe("trial");
    expect(await ownerDb().select().from(billingEvents)).toEqual([]);
  });

  it("trusts only a signature over the exact bytes it received, made recently", async () => {
    const body = JSON.stringify(subscription("evt_1", 1_800_000_000));
    expect(signatureValid(body, signatureFor(body, SECRET), SECRET)).toBe(true);
    expect((await post(body, null)).status).toBe(400);
    expect((await post(body, signatureFor(body, "whsec_another-secret-entirely"))).status).toBe(400);
    // One byte different from what was signed (a re-serialised body would do the same).
    expect((await post(body.replace("growth", "scale"), signatureFor(body, SECRET))).status).toBe(400);
    // A signature kept and replayed ten minutes later.
    expect(signatureValid(body, signatureFor(body, SECRET, new Date(Date.now() - 600_000)), SECRET)).toBe(false);
    expect(signatureValid(body, "t=notanumber,v1=abc", SECRET)).toBe(false);
    expect(await planOfWs(A)).toBe("trial");
    expect(await ownerDb().select().from(billingEvents)).toEqual([]);
    // The real thing goes through.
    const ok = await post(body, signatureFor(body, SECRET));
    expect(await ok.json()).toEqual({ received: true, outcome: "applied" });
    expect(await planOfWs(A)).toBe("growth");
  });

  it("applies an event once, ignores an older one that arrives later, and never lets an event choose its workspace", async () => {
    expect(await applyBillingEvent(subscription("evt_2", 2000, { metadata: { plan: "scale" } }))).toBe("applied");
    // The same event delivered again, also twice at the same moment.
    expect(await applyBillingEvent(subscription("evt_2", 2000, { metadata: { plan: "scale" } }))).toBe("duplicate");
    const both = await Promise.all([applyBillingEvent(subscription("evt_3", 3000, { metadata: { plan: "growth" } })), applyBillingEvent(subscription("evt_3", 3000, { metadata: { plan: "growth" } }))]);
    expect(both.sort()).toEqual(["applied", "duplicate"]);
    expect(await planOfWs(A)).toBe("growth");
    // An event made before the one already applied, arriving late: recorded, changes nothing.
    expect(await applyBillingEvent(subscription("evt_1", 1000, { metadata: { plan: "starter" } }))).toBe("ignored_older");
    expect(await planOfWs(A)).toBe("growth");
    // A customer no workspace holds; a plan this product does not have; the product's own plan; another kind of event.
    expect(await applyBillingEvent(subscription("evt_4", 4000, { customer: "cus_nobody" }))).toBe("ignored_unknown_customer");
    expect(await applyBillingEvent(subscription("evt_5", 5000, { metadata: { plan: "enterprise-gold" } }))).toBe("ignored_plan");
    expect(await applyBillingEvent(subscription("evt_6", 6000, { metadata: { plan: "owner" } }))).toBe("ignored_plan");
    expect(await applyBillingEvent({ id: "evt_7", type: "invoice.paid", created: 7000, data: { object: { customer: "cus_harbour" } } })).toBe("ignored_type");
    expect([await planOfWs(A), await planOfWs(B)]).toEqual(["growth", "trial"]);
    // Not paid for any more, or cancelled: back to the default, nothing more.
    expect(await applyBillingEvent(subscription("evt_8", 8000, { status: "past_due" }))).toBe("applied");
    expect(await planOfWs(A)).toBe("trial");
    expect((await ownerDb().select().from(billingEvents)).length).toBe(8);
    // No workspace can read the events.
    expect(await runInWorkspace(A, async () => (await (await import("@/db/client")).getDb()).select().from(billingEvents))).toEqual([]);
  });
});

describe("how long research is kept", () => {
  let db: Awaited<ReturnType<typeof useTempDb>>;
  const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
  const TEXT = "We schedule a free in-home estimate for every kitchen.";
  beforeEach(async () => {
    resetEnv({});
    db = await useTempDb();
  });
  /** A research run with one page and one quote taken from it. */
  const run = (biz: string, startedAt: string, status = "done") =>
    runInWorkspace(A, async () => {
      const [inv, page, ev] = [newId(), newId(), newId()];
      await db.insert(investigations).values({ id: inv, businessId: biz, status, startedAt });
      await db.insert(pages).values({ id: page, investigationId: inv, businessId: biz, url: "https://fernhill.example/", kind: "home", text: TEXT, textDigest: textDigest(TEXT), extractionVersion: EXTRACTION_VERSION });
      const at = locateQuote(TEXT, TEXT)!;
      await db.insert(evidence).values({ id: ev, businessId: biz, pageId: page, quote: at.quote, startOffset: at.start, endOffset: at.end, textDigest: textDigest(TEXT) });
      return { inv, ev };
    });

  it("deletes a run that was replaced, after its time, and always keeps the newest finished one", async () => {
    const biz = newId();
    await runInWorkspace(A, async () => db.insert(businesses).values({ id: biz, name: "Fernhill", nameNormalized: "fernhill", industry: "generic", firstProvider: "csv" }));
    const old = await run(biz, daysAgo(400));
    const replaced = await run(biz, daysAgo(200));
    const newest = await run(biz, daysAgo(190));
    const failedLately = await run(biz, daysAgo(3), "failed");
    await runInWorkspace(A, async () => db.insert(observations).values({ id: newId(), businessId: biz, investigationId: newest.inv, ref: "o1", kind: "process", statement: "s", evidenceQuote: TEXT, evidenceId: newest.ev, sourceUrl: "https://fernhill.example/" }));

    expect(await runInWorkspace(A, () => sweepOldResearch(new Date(), 180))).toBe(2);
    const left = (await ownerDb().select().from(investigations)).map((i) => i.id).sort();
    // Older than 180 days and replaced: gone, with their pages and the evidence from them. The newest finished one stays although it is older too.
    expect(left).toEqual([newest.inv, failedLately.inv].sort());
    expect((await ownerDb().select().from(pages)).length).toBe(2);
    expect((await ownerDb().select().from(evidence)).map((e) => e.id).sort()).toEqual([newest.ev, failedLately.ev].sort());
    expect(await runInWorkspace(A, () => evidenceThatHolds(biz))).toEqual(new Set([newest.ev, failedLately.ev]));
    void old;
    void replaced;
    // Another workspace's research is not this sweep's to touch.
    expect(await runInWorkspace(B, () => sweepOldResearch(new Date(), 1))).toBe(0);
    expect((await ownerDb().select().from(investigations)).length).toBe(2);
  });
});
