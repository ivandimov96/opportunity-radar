/**
 * The research call of the idea-first flow and what is kept of its answer.
 *
 * Facts and observations go through the same check as always (src/lib/ai/investigate.ts): no verbatim quote
 * on the cited page, no fact. The ideas come back as the model wrote them; whether each one stands is decided
 * afterwards by src/lib/ideas/policy.ts, once the evidence rows exist.
 */
import { callStructured } from "@/lib/ai/client";
import { buildInvestigationInput, validateInvestigation, type InvestigationContext, type PageForModel, type ValidatedFact, type ValidatedObservation } from "@/lib/ai/investigate";
import { getConfig } from "@/lib/config";
import type { DetectedFact } from "@/lib/research/detect";
import { sellerOf } from "@/lib/seller";
import { DEFAULT_SETTINGS } from "@/lib/settings";
import { ideasSystem } from "./prompt";
import { IdeaResearchSchema, type IdeaOutputT, type IdeaResearch } from "./schema";

export const MAX_IDEAS = 3;

export interface IdeaResearchOutcome {
  facts: ValidatedFact[];
  observations: ValidatedObservation[];
  rejected: { key: string; reason: string }[];
  ideas: IdeaOutputT[];
  verdict: "ideas" | "no_idea";
  verdictReason: string;
  warnings: string[];
  model: string;
  costUsd: number;
}

export function validateIdeaResearch(data: IdeaResearch, pages: PageForModel[], detected: DetectedFact[]): Omit<IdeaResearchOutcome, "model" | "costUsd"> {
  const base = validateInvestigation({ facts: data.facts ?? [], observations: data.observations ?? [], opportunities: [], verdict: "no_opportunity", verdict_reason: "" }, pages, detected);
  const warnings = base.warnings.filter((w) => !/no opportunities/i.test(w));
  let ideas = (data.ideas ?? []).filter((i) => i && typeof i.title === "string" && i.title.trim());
  if (ideas.length > MAX_IDEAS) {
    warnings.push(`Kept ${MAX_IDEAS} of ${ideas.length} ideas`);
    ideas = ideas.slice(0, MAX_IDEAS);
  }
  let verdict = data.verdict;
  if (verdict === "no_idea" && ideas.length) {
    // The model's "no" is final: what it returned beside it is not kept.
    warnings.push(`The model returned ${ideas.length} idea(s) with a no_idea verdict; they were dropped`);
    ideas = [];
  }
  if (!ideas.length) verdict = "no_idea";
  return { facts: base.facts, observations: base.observations, rejected: base.rejected, ideas, verdict, verdictReason: (data.verdict_reason ?? "").trim().slice(0, 400), warnings };
}

export async function researchIdeas(business: { id: string; name: string; city?: string | null; region?: string | null; category?: string | null }, pages: PageForModel[], detected: DetectedFact[], ctx: InvestigationContext = {}): Promise<IdeaResearchOutcome> {
  const cfg = getConfig();
  const user = buildInvestigationInput(business, pages, detected, { listing: ctx.listing, focus: ctx.focus }).replace(/Produce the profile facts, the observations, and the consolidated opportunity or a no_opportunity verdict\.\s*$/, "Produce the profile facts, the observations, and the candidate ideas or a no_idea verdict.");
  const result = await callStructured({ stage: "investigate", effort: cfg.AI_INVESTIGATE_EFFORT, system: ideasSystem(ctx.seller ?? sellerOf(DEFAULT_SETTINGS)), user, schema: IdeaResearchSchema, businessId: business.id });
  return { ...validateIdeaResearch(result.data, pages, detected), model: result.model, costUsd: result.usage.costUsd };
}
