/**
 * "Try an example": three made-up businesses, shown with the same screen as real results, at no cost.
 * Product copy, not data: nothing here is stored in a workspace, and every screen that shows it says it
 * is fictional. The domains are `.example`, which can never belong to anyone.
 */
import type { Assessment, IdeaData } from "./types";

const RUBRIC = { fit: { score: 2 as const, reason: "Quote forms are what the example seller builds." }, evidence: { score: 2 as const, reason: "2 independent quotes from the business's pages." }, specificity: { score: 2 as const, reason: "Built from their own words: room, width, photo." }, usefulness: { score: 2 as const, reason: "They can look at the row and use it." }, timing: { score: 1 as const, reason: "Nothing dated: true whenever it is read." } };
const base = { evidenceIds: [], evidenceRefs: [], capability: "I build quote forms for installers that send the result to their existing inbox", contactRole: "whoever answers estimate requests", policyVersion: "example", timing: { kind: "evergreen" as const, eventDate: null } };

export interface ExampleCase {
  key: string;
  business: string;
  where: string;
  outcome: string;
  title: string;
  idea: IdeaData;
  quotes: { quote: string; url: string; readAt: string | null }[];
  contrary: { quote: string; url: string; readAt: string | null }[];
  assessment: Assessment;
  /** The email as it would be drafted, when there is one. */
  email: { subject: string; body: string } | null;
}

export const EXAMPLE_OFFER = "I build quote forms for installers that send the result to their existing inbox. I can send a one-screen sketch.";
export const EXAMPLE_TARGET = "Independent shade installers in Brooklyn that ask customers for measurements and photos.";

export const EXAMPLE_CASES: ExampleCase[] = [
  {
    key: "alder",
    business: "Alder Shade Co.",
    where: "Brooklyn",
    outcome: "An idea to review",
    title: "Keep each window’s photo beside its width",
    idea: { ...base, observation: "They ask customers to email a photo and the width of each window, and to label each photo with the room name.", relevance: "A quote form can take the room, the width and the photo together, one window at a time.", possibleUse: "A quote form with one row per window: room, width and photo, and a button to add another window.", example: { kind: "form_outline", lines: ["Kitchen • 36 in • photo", "Add another window"], inputs: ["room", "width", "photo"], hasSampleValues: true }, possibleNextStep: "Send a one-screen sketch of the form", unknowns: ["How the office handles these emails today", "Whether they already have a form somewhere else", "Whether any time is lost: the example is useful either way"], contraryEvidenceIds: [], contraryNote: null, rubric: RUBRIC, reasonCodes: [], eligible: true },
    quotes: [{ quote: "Email a photo and the width of each window for an estimate.", url: "https://aldershade.example/estimates", readAt: null }, { quote: "Label each photo with the room name.", url: "https://aldershade.example/measuring", readAt: null }],
    contrary: [],
    assessment: { fit: "strong", evidence: "sufficient", route: "published", verification: "unchecked", permission: "unknown", recommendation: "review_idea", reason: "An idea built on what the business itself says is ready for you to judge.", reasonCodes: [], policyVersion: "example" },
    email: { subject: "Window estimates", body: "Hi there,\n\nYou ask customers to label each window photo by room. I’d put the room, width and photo in one row, with an “Add another window” button below it.\n\nI build quote forms that send the whole request to your inbox. Would you like a sketch?" },
  },
  {
    key: "harbor",
    business: "Harbor Blinds",
    where: "Brooklyn",
    outcome: "Passed: already offered",
    title: "Keep each window’s photo beside its width",
    idea: { ...base, observation: "They take photos by email for estimates, and their quote form already takes each window’s room, width and photo.", relevance: "The form you would propose is already there.", possibleUse: "A quote form with one row per window: room, width and photo.", example: { kind: "form_outline", lines: ["Kitchen • 36 in • photo", "Add another window"], inputs: ["room", "width", "photo"], hasSampleValues: true }, possibleNextStep: "", unknowns: [], contraryEvidenceIds: [], contraryNote: "Their quote form already takes each window’s room, width and photo separately.", rubric: RUBRIC, reasonCodes: ["already_offered"], eligible: false },
    quotes: [{ quote: "Email photos for an estimate.", url: "https://harborblinds.example/estimates", readAt: null }],
    contrary: [{ quote: "Add each window’s room, width and photo separately in our quote form.", url: "https://harborblinds.example/quote", readAt: null }],
    assessment: { fit: "excluded", evidence: "thin", route: "published", verification: "unchecked", permission: "unknown", recommendation: "pass", reason: "Their quote form already takes each window’s room, width and photo separately.", reasonCodes: ["already_offered"], policyVersion: "example" },
    email: null,
  },
  {
    key: "eastbank",
    business: "Eastbank Awnings",
    where: "Brooklyn",
    outcome: "Saved without an email",
    title: "No idea yet: research stopped at the first look",
    idea: { ...base, observation: "They ask for the awning width and projection, and a photo of the mounting wall.", relevance: "", possibleUse: "Nothing is proposed yet. What they ask customers for is kept, so the business is worth another look once there is someone to write to.", example: { kind: "paragraph", lines: [], inputs: [], hasSampleValues: false }, possibleNextStep: "", unknowns: ["Whether this business fits: the full research was not paid for", "Who to write to: no email address is published on the pages read"], contraryEvidenceIds: [], contraryNote: null, rubric: { ...RUBRIC, evidence: { score: 1, reason: "One page read." }, usefulness: { score: 0, reason: "No example yet." } }, reasonCodes: ["no_email"], eligible: false },
    quotes: [{ quote: "For a price, tell us the awning width and projection, and send a photo of the mounting wall.", url: "https://eastbankawnings.example", readAt: null }],
    contrary: [],
    assessment: { fit: "unknown", evidence: "thin", route: "missing", verification: "unchecked", permission: "unknown", recommendation: "resolve", reason: "No usable email address was found on the pages read. Whether this business fits is not known yet: research stopped at the first look.", reasonCodes: ["no_email"], policyVersion: "example" },
    email: null,
  },
];
