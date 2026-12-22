/**
 * The unsubscribe link of an email (src/lib/outreach/unsubscribe.ts). Public: whoever holds the link needs
 * no account, and the link itself is the proof. GET shows a page with one button and changes nothing; POST
 * (the button, or a mail program's own "unsubscribe") carries it out.
 */
import { readUnsubscribeToken, unsubscribe, unsubscribeSender } from "@/lib/outreach/unsubscribe";

export const dynamic = "force-dynamic";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const page = (title: string, body: string, status = 200) =>
  new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title><style>body{font:16px/1.5 system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1.25rem;color:#1c1c1c}button{font:inherit;padding:.6rem 1.1rem;border-radius:.5rem;border:0;background:#1c1c1c;color:#fff;cursor:pointer}p{margin:0 0 1rem}</style></head><body><h1 style="font-size:1.25rem">${esc(title)}</h1>${body}</body></html>`,
    { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } },
  );
const NOT_FOUND = () => page("This link does not work", "<p>It may have been cut off when it was copied. You can also reply to the email and ask not to be written to again.</p>", 404);

export async function GET(_req: Request, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  if (!readUnsubscribeToken(token)) return NOT_FOUND();
  const sender = await unsubscribeSender(token);
  if (!sender) return NOT_FOUND();
  // Nothing is changed by opening the link: mail programs and scanners open links on their own.
  return page("Stop these emails?", `<p>Press the button and ${esc(sender)} will not write to this address again.</p><form method="post"><button type="submit">Stop the emails</button></form>`);
}

export async function POST(_req: Request, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  if (!(await unsubscribe(token))) return NOT_FOUND();
  return page("Done", "<p>You will not be written to again from this sender. Nothing more is needed.</p>");
}
