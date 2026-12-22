/**
 * Billing, switched off unless the deployment says otherwise (the migration brief, Phase 8).
 *
 * What a workspace may use is its plan (src/lib/usage), enforced whether or not anyone pays for it: the
 * operator sets a plan by hand on the usage page, and that is the whole of billing while this is off.
 * With BILLING=stripe and a webhook secret, signed events from the payment provider set the plan instead.
 *
 * Nothing here knows a price or a product id. An event names the plan in its own metadata (a key of PLANS),
 * put there by whoever sets up the products at the provider; a plan this product does not know is ignored.
 *
 * An event is trusted only when:
 *   - its signature over the exact bytes received is valid and recent (the provider's scheme: HMAC-SHA256 of
 *     "<timestamp>.<body>" under the webhook secret);
 *   - it has not been seen before (the provider's own id for it);
 *   - the customer it names is the one a workspace holds; and
 *   - it is not older than the event that last set that workspace's plan.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { eq } from "drizzle-orm";
import { firstRow, getDb } from "@/db/client";
import { runAsSystem } from "@/db/scope";
import { FIRST_WORKSPACE_ID, billingEvents, workspaces } from "@/db/schema";
import { DEFAULT_PLAN, PLANS } from "@/lib/usage/plans";

type Env = Record<string, string | undefined>;
export const billingEnabled = (env: Env = process.env) => (env.BILLING ?? "").trim().toLowerCase() === "stripe" && (env.STRIPE_WEBHOOK_SECRET ?? "").trim().length >= 16;

export const SIGNATURE_TOLERANCE_SECONDS = 300;

/** Whether `header` ("t=<unix seconds>,v1=<hex>[,v1=<hex>]") signs exactly `rawBody` under `secret`, recently. */
export function signatureValid(rawBody: string, header: string | null, secret: string, now = new Date()): boolean {
  if (!header || !secret) return false;
  const parts = header.split(",").map((p) => p.trim().split("="));
  const t = Number(parts.find(([k]) => k === "t")?.[1]);
  const given = parts.filter(([k]) => k === "v1").map(([, v]) => v ?? "");
  if (!Number.isFinite(t) || !given.length) return false;
  if (Math.abs(now.getTime() / 1000 - t) > SIGNATURE_TOLERANCE_SECONDS) return false;
  const wanted = Buffer.from(createHmac("sha256", secret).update(`${t}.${rawBody}`, "utf8").digest("hex"));
  return given.some((g) => {
    const got = Buffer.from(g);
    return got.length === wanted.length && timingSafeEqual(got, wanted);
  });
}

/** What a test (or the provider) puts in the header for a body. */
export function signatureFor(rawBody: string, secret: string, at = new Date()): string {
  const t = Math.floor(at.getTime() / 1000);
  return `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${rawBody}`, "utf8").digest("hex")}`;
}

export interface BillingEvent {
  id: string;
  type: string;
  /** Unix seconds, when the provider made it. */
  created: number;
  data: { object: { customer?: string | null; status?: string | null; metadata?: Record<string, string> | null } };
}
export type BillingOutcome = "applied" | "duplicate" | "ignored_older" | "ignored_unknown_customer" | "ignored_type" | "ignored_plan";

/** The plan an event asks for, or null when it does not concern a plan. */
function planOf(event: BillingEvent): { plan: string } | "unknown_plan" | null {
  const sub = event.data.object;
  if (event.type === "customer.subscription.deleted") return { plan: DEFAULT_PLAN };
  if (event.type !== "customer.subscription.created" && event.type !== "customer.subscription.updated") return null;
  // A subscription that is not being paid for gives no more than the default.
  if (!["active", "trialing"].includes(sub.status ?? "")) return { plan: DEFAULT_PLAN };
  const key = sub.metadata?.plan ?? "";
  // The product's own workspace plan is never for sale, and a name this product does not know is not a plan.
  return PLANS[key] && key !== "owner" ? { plan: key } : "unknown_plan";
}

/** Applies one verified event. Safe to call again with the same event, and with events out of order. */
export async function applyBillingEvent(event: BillingEvent): Promise<BillingOutcome> {
  if (!event?.id || typeof event.created !== "number") return "ignored_type";
  return runAsSystem(async () => {
    const db = await getDb();
    if (await db.select({ id: billingEvents.id }).from(billingEvents).where(eq(billingEvents.id, event.id)).then(firstRow)) return "duplicate";
    const createdAt = new Date(event.created * 1000).toISOString();
    const record = async (outcome: Exclude<BillingOutcome, "duplicate">, workspaceId: string | null) => {
      // Two deliveries of one event at the same moment: the second insert finds the first and is a duplicate.
      const stored = await db.insert(billingEvents).values({ id: event.id, provider: "stripe", type: String(event.type).slice(0, 80), workspaceId, createdAt, outcome }).onConflictDoNothing().returning({ id: billingEvents.id });
      return stored.length ? outcome : ("duplicate" as const);
    };
    const wanted = planOf(event);
    if (wanted === null) return record("ignored_type", null);
    const customer = event.data.object.customer ?? "";
    const ws = customer ? await db.select().from(workspaces).where(eq(workspaces.billingCustomerId, customer)).then(firstRow) : undefined;
    // A customer no workspace holds, or the product's own workspace: an event cannot pick its workspace.
    if (!ws || ws.id === FIRST_WORKSPACE_ID) return record("ignored_unknown_customer", null);
    if (wanted === "unknown_plan") return record("ignored_plan", ws.id);
    if (ws.planEventAt && ws.planEventAt >= createdAt) return record("ignored_older", ws.id);
    const outcome = await record("applied", ws.id);
    if (outcome === "applied") await db.update(workspaces).set({ plan: wanted.plan, planEventAt: createdAt }).where(eq(workspaces.id, ws.id));
    return outcome;
  });
}
