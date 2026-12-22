/**
 * Events from the payment provider (src/lib/billing). There is nobody signed in: the event's signature over
 * the exact bytes received is its authority. While billing is switched off this address does not exist.
 */
import { applyBillingEvent, billingEnabled, signatureValid, type BillingEvent } from "@/lib/billing";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  if (!billingEnabled()) return new Response("Not found", { status: 404 });
  // The bytes as they arrived, before anything parses them: a signature is over those and nothing else.
  const raw = await req.text();
  if (raw.length > 1_000_000) return new Response("Too large", { status: 413 });
  if (!signatureValid(raw, req.headers.get("stripe-signature"), process.env.STRIPE_WEBHOOK_SECRET!.trim())) return new Response("Bad signature", { status: 400 });
  let event: BillingEvent;
  try {
    event = JSON.parse(raw) as BillingEvent;
  } catch {
    return new Response("Bad request", { status: 400 });
  }
  const outcome = await applyBillingEvent(event);
  // Every outcome is an answer the provider need not repeat the event for.
  return Response.json({ received: true, outcome });
}
