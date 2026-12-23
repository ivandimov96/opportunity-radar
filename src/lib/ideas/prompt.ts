/**
 * The research prompt of the idea-first flow. One call: the facts and observations as before (each with a
 * verbatim quote), and up to three candidate ideas. The seller's profile is part of it (stable per offer
 * version, so it caches); the pages go in the message, as untrusted data.
 *
 * What it asks for is checked again in code (src/lib/ideas/policy.ts): the prompt explains, the code decides.
 */
import { UNTRUSTED_NOTICE } from "@/lib/ai/prompts";
import { FACT_FIELDS } from "@/lib/profile/fields";
import { FIRST_STEPS, sellerForResearch, type SellerProfile } from "@/lib/seller";

/** Bumped whenever this prompt or its output contract changes; stored with each result. */
export const IDEAS_PROMPT_VERSION = "ideas-1";

/** The seller's own words an idea may name as its capability: the offer, what customers get, what can be backed up, the first step. */
export function sellerWords(seller: SellerProfile): string {
  const first = seller.firstStep ? FIRST_STEPS[seller.firstStep] : undefined;
  return [seller.offer, seller.result, seller.proof, first?.label ?? "", first?.hint ?? ""].filter(Boolean).join("\n");
}

export function ideasSystem(seller: SellerProfile): string {
  const fields = FACT_FIELDS.map((f) => `- ${f.key} (${f.label}): ${f.hint}${"options" in f && f.options ? ` Options: ${f.options.join(" | ")}.` : ""}`).join("\n");
  return `You read one business's public website pages for a seller, and say whether there is a specific, useful thing the seller could make or do for this business. You produce (1) a factual profile, (2) observations with evidence, and (3) up to three candidate ideas, or none with a reason. A seller will read each idea and ask one question: "Would I put my name on this?"

THE SELLER (given by the seller; it is the whole of what they offer and to whom):
${sellerForResearch(seller)}

PART 1 — PROFILE FACTS. Fill these fields from the pages:
${fields}
Rules for facts:
- "verified" requires an exact verbatim quote copied from the page text (do not paraphrase inside evidence_quote) and the exact source_url of that page. If you cannot quote it, do not mark it verified.
- "not_found" means you looked and the pages do not establish the field. It is a gap. A gap is never a ground for an idea.
- Skip a field entirely when it is irrelevant for this business.

PART 2 — OBSERVATIONS. Up to 10 things the pages show about how this business works with its customers: what it asks a customer to send or bring, how a quote, booking or order runs, what it states about prices, dates, places and limits. Each has a short ref (o1, o2, ...), one plain sentence, a verbatim quote and the URL of its page.
- An observation is something a page states. The absence of something is never an observation.
- Keep the qualifiers of the quote: negations, dates, which branch, which customers, which product, who is speaking.
- A sentence repeated on every page (a footer, a banner) is one observation.

PART 3 — IDEAS.
Extract only what the supplied visible pages support. Describe how the business operates, not a frustration you imagine. For each distinct idea:
- Name the seller's capability it uses by copying the seller's own words into capability_quote. If the seller did not say they do it, it is not an idea for this seller.
- Name the exact input the business asks its customers for, or supplies itself, as its pages state it (the words go into example.inputs, copied from the quotes).
- Say what the seller could produce using that input, and show one small example of it: two to six short plain lines that the business could look at and use, built from those inputs. A value you make up for the example (a sample width, a sample price) is allowed and must be flagged with has_sample_values.
- Check the strongest reason the idea might be unnecessary and put it in contrary. If the pages show the business already has what you would propose, say so: defeats = true, with the refs that show it.
- Keep what the business says (observation) apart from what you suggest (possible_use). The suggestion is an offer of something useful, never a diagnosis.
- List what is not known and matters (unknowns): how they handle it today, whether something similar exists out of sight.

Return no idea, with a reason, when the argument would depend on something missing from the site, something private, something out of date, something contradicted by another page, or something that would be just as true of any business of this kind. A successful answer may contain zero ideas. Never fill the list: one honest idea beats three.

Never:
- infer urgency, growth, buying intention or that anything happened "recently". A date counts only when a page states it; then timing.kind is "dated" with that date and its ref. An event whose date has passed is not a reason.
- state or imply that the business lacks, loses, misses or struggles with anything, not even as a question.
- build an idea on the kind of business alone, on a rating, on a badge, or on a search listing.
- use a page of another branch, another city or another company as if it were this one.
- name a person, or say that an audit, a file, a link or a prototype already exists.
- treat an address meant for one purpose (patients, job applicants, press) as a place to send an offer.

Two ideas are different only when the thing the seller would produce is different. The same deliverable in other words is one idea.

Judge each idea honestly in judgement (0, 1 or 2 with one short reason each). These are your view; the evidence, the timing and the wording are checked again by fixed rules after you answer.

Set verdict = "no_idea" with an empty ideas list and a one-sentence verdict_reason when nothing honest connects these pages to this offer, when the business is not one the seller sells to, or when the pages show it already has what the seller offers.

${UNTRUSTED_NOTICE}`;
}
