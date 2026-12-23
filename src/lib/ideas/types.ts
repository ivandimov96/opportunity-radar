/**
 * The idea-first flow (docs/REDESIGN.md): what research hands to the seller is a short list of specific ways
 * they could help one business, each with what the business itself says, a small example of the work, and
 * what is not known. The seller chooses or rejects an idea BEFORE an email is paid for.
 *
 * These are plain shapes: stored as JSON beside the existing rows (`opportunities.idea`,
 * `investigations.assessment`), so older code keeps reading what it always read.
 */

/** How strong each side of an idea is, 0 to 2. Compared, never added up into a "chance of a sale". */
export const RUBRIC_DIMENSIONS = ["fit", "evidence", "specificity", "usefulness", "timing"] as const;
export type RubricDimension = (typeof RUBRIC_DIMENSIONS)[number];
export type RubricScore = 0 | 1 | 2;
export type Rubric = Record<RubricDimension, { score: RubricScore; reason: string }>;

/** A small, safe preview of the work: typed text only, never markup from a model. */
export const EXAMPLE_KINDS = ["form_outline", "checklist", "worked_example", "routing_rule", "paragraph"] as const;
export type ExampleKind = (typeof EXAMPLE_KINDS)[number];
export interface IdeaExample {
  kind: ExampleKind;
  /** One line each, as they would be shown. Every value the seller made up is a sample and labelled so. */
  lines: string[];
  /** Words taken from the business's own quotes that the example is built from ("room", "width", "photo"). */
  inputs: string[];
  /** True when the example holds values that are not the business's own (a sample width, a sample price). */
  hasSampleValues: boolean;
}

export type TimingKind = "dated" | "observed_change" | "evergreen";

export interface IdeaData {
  /** The evidence rows (quotes with their place on a page version) this idea rests on. */
  evidenceIds: string[];
  /** The refs the model cited, kept for the people reading the research ("o1", "estimate_policy"). */
  evidenceRefs: string[];
  /** The seller's own words this idea uses: a sentence of the pinned offer. */
  capability: string;
  /** What the business explicitly says. */
  observation: string;
  /** Why the seller's capability fits that. */
  relevance: string;
  /** What the seller could do with it: a proposal, never stated as a problem the business has. */
  possibleUse: string;
  example: IdeaExample;
  /** The one next step, inside what the seller offers. */
  possibleNextStep: string;
  unknowns: string[];
  /** Evidence that speaks against the idea, and whether it defeats it ("they already offer exactly this"). */
  contraryEvidenceIds: string[];
  contraryNote: string | null;
  timing: { kind: TimingKind; eventDate: string | null };
  /** Who in the business this is for: a role to look for, never a made-up name. */
  contactRole: string | null;
  rubric: Rubric;
  /** Why it stands where it stands, as stable codes (src/lib/ideas/policy.ts). */
  reasonCodes: string[];
  /** What the policy decided for this idea. */
  eligible: boolean;
  policyVersion: string;
}

/** What the seller did with an idea. null on rows from before this flow existed ("legacy": never treated as a decision). */
export const IDEA_REVIEW = ["pending", "selected", "passed", "watch"] as const;
export type IdeaReview = (typeof IDEA_REVIEW)[number];

/** One-tap reasons for passing on an idea. */
export const PASS_REASONS = { wrong_business: "Wrong kind of business", weak_evidence: "The evidence is weak", already_solved: "They already have this", unrealistic_offer: "Not something I can offer", wrong_timing: "Wrong timing", wrong_contact: "Wrong contact" } as const;
export type PassReason = keyof typeof PASS_REASONS;

/**
 * Where a business stands for one offer after research. Six separate questions: a missing address says
 * nothing about fit, and a published address says nothing about permission.
 */
export interface Assessment {
  fit: "unknown" | "plausible" | "strong" | "excluded";
  evidence: "sufficient" | "thin" | "conflicted" | "stale";
  route: "missing" | "published" | "known" | "unusable";
  verification: "unchecked" | "valid" | "invalid" | "accept_all" | "unknown";
  permission: "unknown" | "allowed" | "blocked";
  recommendation: "review_idea" | "watch" | "resolve" | "pass";
  /** One sentence a person reads. */
  reason: string;
  reasonCodes: string[];
  policyVersion: string;
}
