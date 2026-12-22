/**
 * What a seller offers, as plain definitions the browser may load too (no database here): the kinds of
 * offer, and the additional offers a workspace keeps beside the main one of its profile (decision D76).
 */
import { saysEnough } from "./profile-rules";
import { FIRST_STEP_KEYS, type FirstStep } from "./seller";

export const OFFER_KINDS = ["service", "product", "software", "advice"] as const;
export type OfferKind = (typeof OFFER_KINDS)[number] | "";
/** How each kind of offer is named to the person choosing it. */
export const OFFER_KIND_LABEL: Record<(typeof OFFER_KINDS)[number], string> = {
  service: "A service I do for them",
  product: "A product I supply",
  software: "Software, a website or an app",
  advice: "Advice or consulting",
};

/**
 * One more thing the operator sells, beside the main offer of the profile (decision D76). A search is
 * started for one offer; the businesses it finds are researched and written to with that offer in mind.
 * What an offer leaves empty is taken from the main one.
 */
export interface Offer {
  id: string;
  /** A short name the operator recognises it by ("Website care plan"). Never shown to a recipient. */
  name: string;
  /** What it is, in their own words. */
  offer: string;
  /** What a customer gets out of it. */
  result: string;
  kind: OfferKind;
  firstStep: FirstStep | "";
  /** What shows that a business is a good fit for this offer in particular. */
  fitSigns: string;
  /** Results they can back up for this offer. */
  proof: string;
}
/** The id of the offer described by the profile itself. */
export const MAIN_OFFER_ID = "main";
export const MAX_OFFERS = 8;
export const OFFER_NAME_MAX = 60;

const cleanText = (v: unknown, max: number) => String(v ?? "").replace(/\r/g, "").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, max);

/** Offers as they are stored: only those with a name and a real description, without repeats of an id. */
export function parseOffers(input: unknown): Offer[] {
  let rows: unknown = input;
  if (typeof input === "string") {
    try {
      rows = JSON.parse(input || "[]");
    } catch {
      rows = [];
    }
  }
  if (!Array.isArray(rows)) return [];
  const out: Offer[] = [];
  for (const row of rows) {
    const r = (row ?? {}) as Partial<Record<keyof Offer, unknown>>;
    const name = cleanText(r.name, OFFER_NAME_MAX).replace(/\n/g, " ");
    const offer = cleanText(r.offer, 600);
    if (!name || !saysEnough(offer)) continue;
    let id = String(r.id ?? "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 40);
    if (!id || id === MAIN_OFFER_ID || out.some((o) => o.id === id)) id = `o${Date.now().toString(36)}${out.length}`;
    out.push({
      id,
      name,
      offer,
      result: cleanText(r.result, 600),
      kind: (OFFER_KINDS as readonly string[]).includes(String(r.kind)) ? (r.kind as OfferKind) : "",
      firstStep: (FIRST_STEP_KEYS as readonly string[]).includes(String(r.firstStep)) ? (r.firstStep as FirstStep) : "",
      fitSigns: cleanText(r.fitSigns, 600),
      proof: cleanText(r.proof, 800),
    });
    if (out.length >= MAX_OFFERS) break;
  }
  return out;
}
