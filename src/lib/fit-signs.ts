/**
 * "What makes a business worth writing to": the signs a seller wants looked for on a prospect's website.
 * They are kept as plain sentences in one text (`settings.fitSigns`), one per line, which is how the research
 * is given them. This file turns that text into a list and back, and proposes ready-made signs to tick, by
 * the kind of seller and the kind of offer. Every proposal is something a website or a map listing can show.
 */
import { PROFESSIONS } from "./professions";

export const MAX_SIGNS = 8;
export const SIGN_MAX_CHARS = 120;

const sentence = (text: string) => {
  const t = text.replace(/\s+/g, " ").trim().slice(0, SIGN_MAX_CHARS);
  return t ? `${t[0].toUpperCase()}${t.slice(1)}${/[.!?]$/.test(t) ? "" : "."}` : "";
};
const key = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** The signs in a stored text: one per line, or one per sentence for text written before there was a list. */
export function parseSigns(text: string | null | undefined): string[] {
  const out: string[] = [];
  for (const part of String(text ?? "").split(/\n+|(?<=[.!?])\s+/)) {
    const s = sentence(part);
    if (s && !out.some((x) => key(x) === key(s))) out.push(s);
  }
  return out.slice(0, MAX_SIGNS);
}

export const joinSigns = (signs: string[]) => parseSigns(signs.join("\n")).join("\n");

const BY_KIND: Record<string, string[]> = {
  service: ["They receive customers on the premises.", "They have more than one location.", "They are hiring or growing.", "They have several people on the team page."],
  product: ["They have a shop, a showroom or stock on site.", "They list the brands or suppliers they use.", "They opened a new location.", "They run vans or work at customers' premises."],
  software: ["They take bookings or price requests by phone.", "They ask people to download, print or send a form.", "They do repeat visits or issue certificates.", "Their work is made to order."],
  advice: ["They are hiring or opening a new location.", "They mention inspections, licenses or accreditations.", "They have several people on the team page.", "They sell to other businesses."],
};
const ALWAYS = ["They have many reviews.", "They show their prices.", "A person is named as the owner or manager."];

/** Signs to offer as ticks: those of the kind of seller first, then those of the kind of offer, then the ones that suit anyone. */
export function suggestedSigns(profession: string | null | undefined, offerKind: string | null | undefined): string[] {
  const own = parseSigns(PROFESSIONS.find((p) => p.key === profession)?.fitSigns ?? "");
  const out: string[] = [];
  for (const s of [...own, ...(BY_KIND[offerKind ?? ""] ?? []), ...ALWAYS]) if (!out.some((x) => key(x) === key(s))) out.push(s);
  return out.slice(0, 9);
}

export const sameSign = (a: string, b: string) => key(a) === key(b);
