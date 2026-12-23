/**
 * For judging the search experiment by hand: reads each checked website again (its homepage and one more
 * page that matters for the seller), with a plain request and no paid service, and writes a short digest
 * per website to data/private/experiments/judge-digest.json. Costs nothing.
 *
 *   pnpm exec tsx scripts/experiment/judge-digest.ts
 */
import { readFileSync, writeFileSync } from "node:fs";
import { extractPage } from "@/lib/research/html";

const data = JSON.parse(readFileSync("data/private/experiments/search-bakeoff-2026-12-23.json", "utf8")) as { results: { profile: string; domain: string; url: string; name: string | null; outcome: string }[] };

const WORDS: Record<string, RegExp> = {
  local: /book(ing)? (online|now|an appointment|your)|online booking|appointment|our salons|locations|branches|call us|phone us|walk[- ]ins?/gi,
  companies: /co-?pack\w*|private[- ]label|contract (manufactur\w+|pack\w+|food)|toll manufactur\w+|\bOhio\b|, OH\b|SQF|BRC|HACCP|FSSC|kosher|organic certif\w+/g,
  hiring: /careers?|we('| a)re hiring|now hiring|job openings?|open positions?|join our team|apply (now|today|for)|employees|team members|square (feet|foot)|sq\.? ?ft|New Jersey|, NJ\b/g,
};
const NEXT: Record<string, RegExp> = { local: /book|appointment|locations|salons|contact/i, companies: /co-?pack|private|contract|capabilit|services|about|contact/i, hiring: /career|job|employment|join|about|contact/i };
const BOOKING_HOSTS = /fresha|phorest|booksy|treatwell|timely|vagaro|squareup|square\.site|salonized|getslick|nearcut|salonspy|setmore|calendly|acuity|shortcuts|salon-?iq|mindbody|schedul/i;

async function get(url: string): Promise<{ ok: boolean; status: number | string; html: string; final: string }> {
  try {
    const res = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(20_000), headers: { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36", Accept: "text/html,*/*" } });
    const html = (await res.text()).slice(0, 1_500_000);
    return { ok: res.ok, status: res.status, html, final: res.url };
  } catch (err) {
    return { ok: false, status: err instanceof Error ? err.message.slice(0, 80) : "error", html: "", final: url };
  }
}
const snippets = (text: string, re: RegExp, max: number) => {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const m of text.matchAll(re)) {
    const k = m[0].toLowerCase();
    if (seen.has(k) && out.length > 3) continue;
    seen.add(k);
    const s = text.slice(Math.max(0, m.index! - 80), m.index! + m[0].length + 90).replace(/\s+/g, " ").trim();
    out.push(s);
    if (out.length >= max) break;
  }
  return out;
};

const seen = new Set<string>();
const out: Record<string, unknown>[] = [];
const todo = data.results.filter((r) => !seen.has(`${r.profile}:${r.domain}`) && seen.add(`${r.profile}:${r.domain}`));
for (let i = 0; i < todo.length; i += 6) {
  const batch = await Promise.all(
    todo.slice(i, i + 6).map(async (r) => {
      const home = await get(r.url);
      if (!home.html) return { profile: r.profile, domain: r.domain, name: r.name, status: home.status, note: "did not load" };
      const page = extractPage(home.html, home.final);
      const next = page.links.find((l) => NEXT[r.profile].test(`${l.text} ${l.href}`) && l.href.startsWith("http") && new URL(l.href).hostname.replace(/^www\./, "").endsWith(r.domain.replace(/^www\./, "")) && l.href.replace(/\/$/, "") !== home.final.replace(/\/$/, ""));
      let more: { url: string; start: string; hits: string[] } | null = null;
      if (next) {
        const sub = await get(next.href);
        if (sub.html) {
          const sp = extractPage(sub.html, sub.final);
          more = { url: next.href.slice(0, 90), start: sp.text.slice(0, 300), hits: snippets(sp.text, WORDS[r.profile], 6) };
        }
      }
      return {
        profile: r.profile,
        domain: r.domain,
        name: r.name,
        status: home.status,
        final: home.final === r.url ? undefined : home.final.slice(0, 80),
        title: page.title?.slice(0, 120),
        meta: page.metaDescription?.slice(0, 200),
        chars: page.text.length,
        start: page.text.slice(0, 500),
        hits: snippets(page.text, WORDS[r.profile], 8),
        booking: r.profile === "local" ? [...new Set(page.links.filter((l) => BOOKING_HOSTS.test(l.href)).map((l) => { try { return new URL(l.href).hostname; } catch { return l.href.slice(0, 40); } }))].slice(0, 4) : undefined,
        nav: page.links.filter((l) => /career|job|locations|our salons|book/i.test(l.text)).map((l) => l.text.trim().slice(0, 30)).filter((v, j, a) => a.indexOf(v) === j).slice(0, 6),
        more,
      };
    }),
  );
  out.push(...batch);
}
writeFileSync("data/private/experiments/judge-digest.json", JSON.stringify(out, null, 1));
console.log(`${out.length} websites read; ${out.filter((o) => o.note).length} did not load`);
