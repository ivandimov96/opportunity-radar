/**
 * A small fictional world for the idea-first flow (docs/REDESIGN.md, section 6 of the brief): a seller who
 * builds quote forms, four shade and awning businesses that do not exist, their websites, and a stand-in for
 * the model that answers the way a careful model would. Used by the tests and by the isolated local demo
 * (scripts/demo). Every name is made up and every domain is `.example`.
 *
 *   Alder Shade Co.    two quotes that carry an idea                → an idea to review
 *   Harbor Blinds      the same request, and a form that does it    → passed: already offered
 *   Eastbank Awnings   a relevant clue and no email address         → saved without an email
 *   Kings Shades       one line of text                             → thin: watch
 */

export const SELLER = {
  senderName: "Nell Harbour",
  senderCompany: "Harbour Forms",
  offer: "I build quote forms for installers that send the result to their existing inbox.",
  offerResult: "Every request arrives complete, in the inbox they already use.",
  firstStep: "example",
  offerKind: "service",
  targetKinds: ["window shade installers"],
} as const;
export const CAPABILITY = "quote forms for installers that send the result to their existing inbox";

const page = (title: string, body: string, nav = "") => `<html><head><title>${title}</title></head><body><nav>${nav}</nav><main>${body}</main></body></html>`;
const NAV = `<a href="/services">Our services</a><a href="/estimates">Estimates</a><a href="/how-it-works">How it works</a><a href="/contact">Contact</a>`;

export const SITES: Record<string, string> = {
  // Alder Shade Co.
  "https://aldershade.example": page("Alder Shade Co.", `<h1>Alder Shade Co.</h1><p>We install roller, Roman and solar shades in Brooklyn homes.</p><p>Family run since 2009.</p><a href="mailto:office@aldershade.example">office@aldershade.example</a>`, NAV),
  "https://aldershade.example/services": page("Our services", `<h1>Our services</h1><p>Shades are made to measure and fitted by our own installers.</p><p>Motorised shades are fitted with a wall switch or a remote.</p>`, NAV),
  "https://aldershade.example/estimates": page("Estimates", `<h1>Estimates</h1><p>Email a photo and the width of each window for an estimate.</p><p>Estimates are free and usually sent within two working days.</p>`, NAV),
  "https://aldershade.example/how-it-works": page("How it works", `<h1>How it works</h1><p>Label each photo with the room name.</p><p>Measure the width at the top, middle and bottom of the frame.</p>`, NAV),
  "https://aldershade.example/contact": page("Contact", `<h1>Contact</h1><p>Office hours: Monday to Friday, 9am to 5pm.</p><p>Write to office@aldershade.example</p>`, NAV),
  // Harbor Blinds: asks for photos by email AND has the very form the seller would propose.
  "https://harborblinds.example": page("Harbor Blinds", `<h1>Harbor Blinds</h1><p>Blinds and shades fitted across Brooklyn and Queens.</p><p>Showroom open Saturdays.</p><a href="mailto:hello@harborblinds.example">hello@harborblinds.example</a>`, `<a href="/services">Services</a><a href="/estimates">Estimates</a><a href="/quote">Get a quote</a><a href="/contact">Contact</a>`),
  "https://harborblinds.example/services": page("Services", `<h1>Services</h1><p>Wood, faux wood and aluminium blinds, measured and fitted.</p><p>Repairs to cords and slats are done in our workshop.</p>`),
  "https://harborblinds.example/estimates": page("Estimates", `<h1>Estimates</h1><p>Email photos for an estimate.</p><p>We reply within one working day.</p>`),
  "https://harborblinds.example/quote": page("Get a quote", `<h1>Get a quote</h1><p>Add each window's room, width and photo separately in our quote form.</p><form action="/quote"><input name="room"><input name="width"><input type="file" name="photo"><button>Add another window</button></form>`),
  "https://harborblinds.example/contact": page("Contact", `<h1>Contact</h1><p>hello@harborblinds.example</p><p>Open Monday to Saturday.</p>`),
  // Eastbank Awnings: a relevant clue, and no email address anywhere.
  "https://eastbankawnings.example": page("Eastbank Awnings", `<h1>Eastbank Awnings</h1><p>For a price, tell us the awning width and projection, and send a photo of the mounting wall.</p><p>Call 718-555-0144.</p>`, `<a href="/contact">Contact</a>`),
  "https://eastbankawnings.example/contact": page("Contact", `<h1>Contact</h1><p>Call 718-555-0144, Monday to Friday.</p>`),
  // Kings Shades: one line.
  "https://kingsshades.example": page("Kings Shades", `<h1>Kings Shades</h1><p>Custom shades in Brooklyn.</p><a href="mailto:info@kingsshades.example">info@kingsshades.example</a>`),
};

/** Google Maps listings as the search provider returns them. */
export const LISTINGS = [
  { position: 1, title: "Alder Shade Co.", placeId: "pl-alder", cid: "101", latitude: 40.678, longitude: -73.944, rating: 4.8, ratingCount: 64, type: "Window treatment store", types: ["Window treatment store"], address: "12 Sample Street, Brooklyn, NY 11201", phoneNumber: "(718) 555-0101", website: "https://aldershade.example" },
  { position: 2, title: "Harbor Blinds", placeId: "pl-harbor", cid: "102", latitude: 40.681, longitude: -73.95, rating: 4.6, ratingCount: 91, type: "Window treatment store", types: ["Window treatment store"], address: "48 Sample Avenue, Brooklyn, NY 11205", phoneNumber: "(718) 555-0102", website: "https://harborblinds.example" },
  { position: 3, title: "Eastbank Awnings", placeId: "pl-eastbank", cid: "103", latitude: 40.69, longitude: -73.93, rating: 4.5, ratingCount: 37, type: "Awning supplier", types: ["Awning supplier"], address: "7 Sample Road, Brooklyn, NY 11206", phoneNumber: "(718) 555-0144", website: "https://eastbankawnings.example" },
  { position: 4, title: "Kings Shades", placeId: "pl-kings", cid: "104", latitude: 40.67, longitude: -73.96, rating: 4.2, ratingCount: 12, type: "Window treatment store", types: ["Window treatment store"], address: "3 Sample Place, Brooklyn, NY 11215", phoneNumber: "(718) 555-0104", website: "https://kingsshades.example" },
];

const obs = (ref: string, kind: string, statement: string, quote: string, url: string) => ({ ref, kind, statement, evidence_quote: quote, source_url: url });
const judgement = (fit: number, specificity: number, usefulness: number) => ({ fit: { score: fit, reason: "The seller builds exactly this." }, specificity: { score: specificity, reason: "Built from what they ask customers for." }, usefulness: { score: usefulness, reason: "They can look at the row and use it." } });

/** The idea a careful model returns for Alder: one row per window, from the two things the business asks for. */
export const ALDER_IDEA = {
  title: "Keep each window's photo beside its width",
  capability_quote: CAPABILITY,
  evidence_refs: ["o1", "o2"],
  observation: "They ask customers to email a photo and the width of each window, and to label each photo with the room name.",
  relevance: "A quote form can take the room, the width and the photo together, one window at a time, and send it to the inbox they already use.",
  possible_use: "A quote form with one row per window: room, width and photo, and a button to add another window.",
  example: { kind: "form_outline", lines: ["Kitchen • 36 in • photo", "Add another window"], inputs: ["room", "width", "photo", "window"], has_sample_values: true },
  possible_next_step: "Send a one-screen sketch of the form",
  unknowns: ["How the office handles the emails today", "Whether they already have a form somewhere else"],
  contrary: { refs: [], defeats: false, note: "They may be content with email as it is." },
  timing: { kind: "evergreen", event_date: "", ref: "" },
  contact_role: "whoever answers estimate requests",
  judgement: judgement(2, 2, 2),
};

const RESEARCH: Record<string, unknown> = {
  "Alder Shade Co.": {
    facts: [{ key: "summary", status: "verified", value: "Installs roller, Roman and solar shades in Brooklyn homes", evidence_quote: "We install roller, Roman and solar shades in Brooklyn homes.", source_url: "https://aldershade.example" }],
    observations: [
      obs("o1", "process", "Customers email a photo and the width of each window to get an estimate.", "Email a photo and the width of each window for an estimate.", "https://aldershade.example/estimates"),
      obs("o2", "process", "Customers are asked to label each photo with the room name.", "Label each photo with the room name.", "https://aldershade.example/how-it-works"),
      obs("o3", "process", "Estimates are free and usually sent within two working days.", "Estimates are free and usually sent within two working days.", "https://aldershade.example/estimates"),
      obs("o4", "process", "Widths are measured at the top, middle and bottom of the frame.", "Measure the width at the top, middle and bottom of the frame.", "https://aldershade.example/how-it-works"),
      obs("o5", "offering", "Shades are made to measure and fitted by their own installers.", "Shades are made to measure and fitted by our own installers.", "https://aldershade.example/services"),
      obs("o6", "offering", "Motorised shades are fitted with a wall switch or a remote.", "Motorised shades are fitted with a wall switch or a remote.", "https://aldershade.example/services"),
    ],
    // The second entry is the first one in other words: one idea said twice must not fill the pane.
    ideas: [ALDER_IDEA, { ...ALDER_IDEA, title: "Keep each window's photo beside its width", possible_use: "One row per window in a quote form: the room, the width and the photo together." }],
    verdict: "ideas",
    verdict_reason: "They ask for exactly the inputs a quote form would collect.",
  },
  "Harbor Blinds": {
    facts: [{ key: "summary", status: "verified", value: "Blinds and shades fitted across Brooklyn and Queens", evidence_quote: "Blinds and shades fitted across Brooklyn and Queens.", source_url: "https://harborblinds.example" }],
    observations: [
      obs("o1", "process", "Customers can email photos for an estimate.", "Email photos for an estimate.", "https://harborblinds.example/estimates"),
      obs("o2", "capability", "Their quote form takes each window's room, width and photo separately.", "Add each window's room, width and photo separately in our quote form.", "https://harborblinds.example/quote"),
      obs("o3", "process", "They reply within one working day.", "We reply within one working day.", "https://harborblinds.example/estimates"),
      obs("o4", "offering", "Wood, faux wood and aluminium blinds are measured and fitted.", "Wood, faux wood and aluminium blinds, measured and fitted.", "https://harborblinds.example/services"),
      obs("o5", "offering", "Cord and slat repairs are done in their workshop.", "Repairs to cords and slats are done in our workshop.", "https://harborblinds.example/services"),
    ],
    ideas: [{ ...ALDER_IDEA, evidence_refs: ["o1", "o2"], observation: "They take photos by email for estimates, and their quote form already takes each window's room, width and photo.", contrary: { refs: ["o2"], defeats: true, note: "Their quote form already takes each window's room, width and photo separately." } }],
    verdict: "ideas",
    verdict_reason: "The pages show the form the seller would propose.",
  },
  "Kings Shades": { facts: [], observations: [obs("o1", "offering", "They make custom shades in Brooklyn.", "Custom shades in Brooklyn.", "https://kingsshades.example")], ideas: [], verdict: "no_idea", verdict_reason: "The site is one line: too little on the pages to build an idea on." },
};

/** The reference email of the brief for Alder, with whatever greeting the product decided. */
export const ALDER_EMAIL = {
  subject: "Window estimates",
  body: (greeting: string) => `${greeting}\n\nYou ask customers to label each window photo by room. I'd put the room, width and photo in one row, with an "Add another window" button below it.\n\nI build quote forms that send the whole request to your inbox. Would you like a sketch?`,
  fact: "You ask customers to label each window photo by room",
  proposal: "I'd put the room, width and photo in one row",
  seller: "I build quote forms that send the whole request to your inbox",
};

export interface BrainCall {
  system: string;
  user: string;
}
/** How many times each kind of call was made: a test asserts on these ("zero writer calls until an idea is chosen"). */
export const calls = { research: 0, write: 0, check: 0, other: 0 };
export const resetCalls = () => Object.assign(calls, { research: 0, write: 0, check: 0, other: 0 });

/** The stand-in for the model. Deterministic: the same question gets the same answer. */
export function brain(call: BrainCall): unknown {
  const { system, user } = call;
  if (system.startsWith("You read one business's public website pages")) {
    calls.research++;
    const name = /^Business: ([^\n(]+?)(?: \(|\n)/m.exec(user)?.[1]?.trim() ?? "";
    return RESEARCH[name] ?? { facts: [], observations: [], ideas: [], verdict: "no_idea", verdict_reason: "Nothing on these pages connects to this offer." };
  }
  if (system.startsWith("You write one short first email") || system.startsWith("You write one short follow-up")) {
    calls.write++;
    const greeting = /^Greeting to start with: (.+)$/m.exec(user)?.[1]?.trim() ?? "Hi there,";
    const labelRef = /\[(q\d+)\] "[^"]*Label each photo[^"]*"/.exec(user)?.[1];
    if (system.startsWith("You write one short follow-up")) {
      const body = `${greeting}\n\nFor two windows in the same room, I'd label them "Kitchen 1" and "Kitchen 2" in the email too. Would that format work for your team?`;
      return { abstain: false, abstain_reason: "", subject: "", body, next_action: "Say whether the format works", claims: [{ text: `I'd label them "Kitchen 1" and "Kitchen 2" in the email too`, kind: "proposal", refs: ["idea"] }] };
    }
    if (!labelRef) return { abstain: true, abstain_reason: "The quotes given do not connect to this offer.", subject: "", body: "", next_action: "", claims: [] };
    return { abstain: false, abstain_reason: "", subject: ALDER_EMAIL.subject, body: ALDER_EMAIL.body(greeting), next_action: "Say whether they would like a sketch", claims: [{ text: ALDER_EMAIL.fact, kind: "prospect_fact", refs: [labelRef] }, { text: ALDER_EMAIL.proposal, kind: "proposal", refs: ["idea"] }, { text: ALDER_EMAIL.seller, kind: "seller_claim", refs: ["seller"] }] };
  }
  if (system.startsWith("You verify an outreach email")) {
    calls.check++;
    const email = user.split("EMAIL TO VERIFY")[1] ?? "";
    const labelRef = /\[(q\d+)\] "[^"]*Label each photo[^"]*"/.exec(user)?.[1] ?? "q1";
    const statements: { text: string; verdict: string; evidence: string[]; note: string }[] = [];
    if (email.includes(ALDER_EMAIL.fact)) statements.push({ text: ALDER_EMAIL.fact, verdict: "supported", evidence: [labelRef], note: "" });
    if (email.includes(ALDER_EMAIL.seller)) statements.push({ text: ALDER_EMAIL.seller, verdict: "supported", evidence: ["seller"], note: "" });
    if (email.includes(ALDER_EMAIL.proposal)) statements.push({ text: ALDER_EMAIL.proposal, verdict: "hypothesis", evidence: [], note: "A proposal." });
    // What a careful reader catches in an edit: a need nobody stated, an "only" the page does not say.
    const invented = /(?:you(?:'re| are) probably losing leads|losing leads|you only take quotes by email|customers (?:are )?struggl\w+)/i.exec(email);
    if (invented) statements.push({ text: invented[0], verdict: "unsupported", evidence: [], note: "Nothing on their pages says this." });
    return { statements, tone_problems: [] };
  }
  if (system.startsWith("You read one reply")) {
    calls.other++;
    return { category: "wants_info", confidence: 0.9, summary: "They would like the sketch and ask whether their email address changes.", suggested_reply: "You can keep the same inbox. Each window would have a room name, width and photo, followed by an “Add another window” button." };
  }
  calls.other++;
  throw new Error(`The test world has no answer for this call: ${system.slice(0, 60)}`);
}

/** What Firecrawl returns for a page of the world (the shape of `scrapePage`). */
export function scrapeOf(url: string) {
  const key = url.replace(/\/$/, "");
  const base = { url, finalUrl: url, markdown: null, links: [] as string[], title: null, description: null, ms: 1, credits: 1 };
  const body = SITES[key];
  return body ? { ...base, statusCode: 200, rawHtml: body, error: null } : { ...base, statusCode: 404, rawHtml: null, error: "HTTP 404" };
}
