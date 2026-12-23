/**
 * What the research model answers in for the idea-first flow: the same facts and observations as before
 * (each with a verbatim quote), and up to three candidate ideas. The model is never asked to fill a quota:
 * no idea, with a reason, is a full answer.
 *
 * As in src/lib/ai/schemas.ts, sizes and ranges are said in the descriptions and enforced in code afterwards
 * (src/lib/ideas/policy.ts), not as schema constraints.
 */
import { z } from "zod";
import { FactOutput, ObservationOutput } from "@/lib/ai/schemas";
import { EXAMPLE_KINDS } from "./types";

const Judgement = z.object({ score: z.number().describe("0, 1 or 2."), reason: z.string().describe("One short sentence.") });

export const IdeaOutput = z.object({
  title: z.string().describe("The suggestion as an action in everyday words, e.g. 'Keep each window's photo beside its width'. Not a product name, not a benefit claim."),
  capability_quote: z.string().describe("The words of THE SELLER block that this idea uses, copied exactly (a phrase of at least four words). The idea must be something those words cover."),
  evidence_refs: z.array(z.string()).describe("Observation refs and verified fact keys this idea rests on. At least two different things the business itself says."),
  observation: z.string().describe("What the business explicitly says, in one or two plain sentences. Only what the cited quotes state."),
  relevance: z.string().describe("Why the seller's capability fits exactly that, in one or two sentences."),
  possible_use: z.string().describe("What the seller could make or do with it. A proposal. Never stated as a problem the business has, never as something it lacks."),
  example: z.object({
    kind: z.enum(EXAMPLE_KINDS),
    lines: z.array(z.string()).describe("A small example of the work itself, two to six short lines of plain text, built from the inputs the business asks for or supplies."),
    inputs: z.array(z.string()).describe("The words from the cited quotes that the example is built from (e.g. 'room', 'width', 'photo'), each copied as it appears in a quote."),
    has_sample_values: z.boolean().describe("True when a line holds a value that is not the business's own (a sample width, a sample price)."),
  }),
  possible_next_step: z.string().describe("The one next step the seller can actually take, inside what the seller offers. No meeting request unless that is the seller's stated first step."),
  unknowns: z.array(z.string()).describe("What is not known and matters: how they handle it today, whether they already have this."),
  contrary: z.object({
    refs: z.array(z.string()).describe("Observation refs or fact keys that speak against the idea. Empty when there are none."),
    defeats: z.boolean().describe("True when the pages show the business already has what the idea proposes, or the idea no longer holds."),
    note: z.string().describe("The strongest reason the idea might be unnecessary, in one sentence."),
  }),
  timing: z.object({
    kind: z.enum(["dated", "observed_change", "evergreen"]).describe("dated = a page states an event with a date; evergreen = nothing dated; observed_change only when two versions of a page were given."),
    event_date: z.string().describe("The date the page states, as YYYY-MM-DD. Empty unless dated."),
    ref: z.string().describe("The observation ref or fact key whose quote states the date. Empty unless dated."),
  }),
  contact_role: z.string().describe("Who in the business this is for, as a role ('whoever answers estimate requests'). Never a name. Empty when unclear."),
  judgement: z.object({ fit: Judgement, specificity: Judgement, usefulness: Judgement }).describe("fit: 0 outside the offer, 1 adjacent work, 2 an explicit capability of the seller. specificity: 0 the same idea works with another business's name, 1 true of the whole industry, 2 a concrete input of this business shapes the example. usefulness: 0 a vague benefit, 1 a named deliverable, 2 the recipient can use the small example as it stands."),
});
export type IdeaOutputT = z.infer<typeof IdeaOutput>;

export const IdeaResearchSchema = z.object({
  facts: z.array(FactOutput).describe("One entry per profile field you can assess from the pages. Skip fields you cannot assess."),
  observations: z.array(ObservationOutput).describe("At most 10 things the pages show, each with a verbatim quote."),
  ideas: z.array(IdeaOutput).describe("At most three, each genuinely different. Empty when no honest idea connects these pages to this offer."),
  verdict: z.enum(["ideas", "no_idea"]),
  verdict_reason: z.string().describe("One or two sentences. For no_idea: which of these it is: outside what the seller sells to, already offered, too little on the pages, or nothing that connects."),
});
export type IdeaResearch = z.infer<typeof IdeaResearchSchema>;
