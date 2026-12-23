/**
 * A model that names a profile field outside the list costs that one fact, not the whole answer.
 * (Live on 2026-12-23: one such field in an answer of a dozen facts, and the research of a business was lost.)
 */
import { describe, expect, it } from "vitest";
import { validateInvestigation } from "@/lib/ai/investigate";
import { InvestigationSchema } from "@/lib/ai/schemas";
import { IdeaResearchSchema } from "@/lib/ideas/schema";

const page = { url: "https://northgatesteel.example", kind: "home", title: "Northgate Steel", text: "Northgate Steel cuts and bends steel to order. Family owned since 1981." };
const answer = {
  facts: [
    { key: "summary", status: "verified", value: "Cuts and bends steel to order", evidence_quote: "Northgate Steel cuts and bends steel to order.", source_url: page.url },
    { key: "delivery_radius", status: "verified", value: "50 miles", evidence_quote: "Family owned since 1981.", source_url: page.url },
  ],
  observations: [],
  opportunities: [],
  verdict: "no_opportunity",
  verdict_reason: "Nothing connects.",
};

describe("a fact for a field that does not exist", () => {
  it("is read, rejected by name, and the rest of the answer is kept", () => {
    const parsed = InvestigationSchema.safeParse(answer);
    expect(parsed.success).toBe(true);
    const out = validateInvestigation(parsed.data!, [page], []);
    expect(out.facts.map((f) => f.key)).toEqual(["summary"]);
    expect(out.rejected).toEqual([{ key: "delivery_radius", reason: "unknown field" }]);
  });

  it("holds for the research of the idea-first flow too", () => {
    expect(IdeaResearchSchema.safeParse({ facts: answer.facts, observations: [], ideas: [], verdict: "no_idea", verdict_reason: "" }).success).toBe(true);
  });
});
