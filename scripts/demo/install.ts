/**
 * Puts the fictional world of tests/fixtures/world.ts in the place of every outside service, for ONE process:
 * the map search, the website reader, the model, robots.txt and DNS. Nothing leaves the computer and
 * nothing is spent. Loaded only by the demo worker (scripts/demo/worker.ts); it refuses to load anywhere
 * but a test environment, so it can never stand in for a real service in development or production.
 */
import { LISTINGS, SITES, brain } from "../../tests/fixtures/world";
import { _setProviderForTests } from "@/lib/ai/client";
import { _setSerperFetch } from "@/lib/discovery/google-maps";
import { deliverToFakeInbox, fakeMail } from "@/lib/mail/fake";
import { _setFirecrawlFetch } from "@/lib/research/firecrawl";
import { _setRobotsFetch } from "@/lib/research/robots";
import { _setLookupForTests } from "@/lib/research/url-guard";

if (process.env.APP_ENV !== "test") throw new Error("scripts/demo/install.ts only runs with APP_ENV=test (the isolated demo). It was not loaded.");
if (!/@(127\.0\.0\.1|localhost)[:/].*\/radar_(demo|e2e)/.test(process.env.DATABASE_URL ?? "")) throw new Error("The demo runs on the local databases radar_demo or radar_e2e only.");

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

// DNS: every made-up domain "resolves" to an ordinary public address. Nothing ever connects to it: the website
// reader's transport is replaced just below, and robots.txt is answered here too.
_setLookupForTests((async () => [{ address: "93.184.216.34", family: 4 }]) as never);
_setRobotsFetch(async () => ({ ok: false, text: async () => "" }));
_setSerperFetch((async () => json({ ll: "@40.6782,-73.9442,13z", places: LISTINGS, credits: 3 })) as typeof fetch);
_setFirecrawlFetch(async (url, init) => {
  if (url.includes("/map")) return json({ success: true, links: [] });
  const target = String((JSON.parse(String(init.body ?? "{}")) as { url?: string }).url ?? "").replace(/\/$/, "");
  const html = SITES[target];
  return json({ success: true, data: html ? { rawHtml: html, metadata: { statusCode: 200, url: target } } : { metadata: { statusCode: 404, url: target, error: "Not found" } } });
});
_setProviderForTests({
  key: "anthropic",
  label: "The demo's stand-in for the model",
  defaults: { investigate: "claude-haiku-5-5", outreach: "claude-opus-5-5" },
  isConfigured: () => true,
  call: async (c) => ({ output: brain({ system: c.system, user: c.user }), model: c.model, usage: { input: 1200, output: 300, cacheRead: 0, cacheWrite: 0 }, stopReason: "end" as const }),
});

// A reply, so the rest of the journey can be tried: whoever is written to answers once, a few seconds later.
const answered = new Set<string>();
setInterval(() => {
  for (const m of fakeMail().sent) {
    const id = m.messageId ?? "";
    if (!id || answered.has(id) || m.inReplyTo) continue;
    answered.add(id);
    deliverToFakeInbox({ from: { address: m.to, name: "Office" }, subject: `Re: ${m.subject}`, inReplyTo: id, references: [id], text: "Sure, send the sketch. Does our email change?" });
  }
}, 3000).unref();

console.log("[demo] the fictional world stands in for the map search, the website reader and the model. Nothing leaves this computer.");
