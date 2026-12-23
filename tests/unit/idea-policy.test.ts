/**
 * The fixed rules that judge an idea (src/lib/ideas/policy.ts), against the reference cases of the brief:
 * a different offer with a worked sum, a dated event and its negative controls, an idea outside the offer,
 * an invented need, a name-swap, and the six separate answers of the assessment.
 */
import { describe, expect, it } from "vitest";
import { assess, capabilityIsSellers, evaluateIdea, fateOf, independentQuotes, legacyVerdict, rankIdeas, safeLines, wrongArithmetic, type EvidenceRef } from "@/lib/ideas/policy";
import type { IdeaOutputT } from "@/lib/ideas/schema";
import { ALDER_IDEA, CAPABILITY, SELLER } from "../fixtures/world";

const NOW = new Date("2026-12-23T10:00:00Z");
const ev = (ref: string, quote: string): [string, EvidenceRef] => [ref, { ref, evidenceId: `ev-${ref}`, quote, sourceUrl: "https://aldershade.example/estimates" }];
const ALDER = new Map([ev("o1", "Email a photo and the width of each window for an estimate."), ev("o2", "Label each photo with the room name.")]);
const sellerText = `${SELLER.offer}\n${SELLER.offerResult}`;
const run = (idea: Partial<IdeaOutputT>, evidence = ALDER, seller = sellerText, peerExamples: string[] = []) => evaluateIdea({ idea: { ...(ALDER_IDEA as unknown as IdeaOutputT), ...idea }, evidence, sellerText: seller, now: NOW, peerExamples });

describe("the rules that judge an idea", () => {
  it("shows an idea built on two of the business's own sentences and the seller's own words", () => {
    const idea = run({});
    expect(idea).toMatchObject({ eligible: true, reasonCodes: [] });
    expect(idea.rubric).toMatchObject({ fit: { score: 2 }, evidence: { score: 2 }, specificity: { score: 2 }, usefulness: { score: 2 }, timing: { score: 1 } });
    expect(idea.evidenceIds).toEqual(["ev-o1", "ev-o2"]);
    expect(fateOf(idea)).toBe("review");
  });

  it("counts evidence, never takes it on trust: the same sentence twice is one, an unknown ref is none", () => {
    expect(independentQuotes([ALDER.get("o1")!, { ...ALDER.get("o1")!, ref: "footer" }])).toHaveLength(1);
    const one = run({ evidence_refs: ["o1", "o9", "made_up"] });
    expect(one).toMatchObject({ eligible: false });
    expect(one.reasonCodes).toEqual(expect.arrayContaining(["single_fact", "unknown_citation"]));
    expect(fateOf(one)).toBe("watch"); // a single strong fact is kept to watch, not written about
    expect(run({ evidence_refs: ["nope"] }).reasonCodes).toContain("no_evidence");
  });

  it("refuses an idea the seller's own words do not cover, a need nobody stated, and urgency nobody stated", () => {
    expect(capabilityIsSellers(CAPABILITY, sellerText)).toBe(true);
    expect(capabilityIsSellers("quote forms", sellerText)).toBe(false); // two words name nothing
    expect(run({ capability_quote: "a customer portal with online payments" }).reasonCodes).toContain("outside_offer");
    expect(run({ possible_use: "A form, because they have no online way to ask for a quote." }).reasonCodes).toContain("invented_need");
    expect(run({ relevance: "They are probably losing leads to slower replies." }).reasonCodes).toContain("invented_need");
    expect(run({ observation: "They recently started asking for photos." }).reasonCodes).toContain("invented_urgency");
    for (const bad of [run({ capability_quote: "a customer portal with online payments" }), run({ relevance: "They are probably losing leads." })]) expect(fateOf(bad)).toBe("pass");
  });

  it("refuses the same idea with another name on it: nothing of the business's own shapes the example", () => {
    const swap = run({ example: { kind: "form_outline", lines: ["Your phone number", "Your message"], inputs: ["phone number", "message"], has_sample_values: false } });
    expect(swap.reasonCodes).toContain("name_swap");
    expect(swap.eligible).toBe(false);
    // A pure match on the kind of business: no input, no example.
    expect(run({ example: { kind: "paragraph", lines: [], inputs: [], has_sample_values: false } }).reasonCodes).toEqual(expect.arrayContaining(["no_example", "name_swap"]));
    // Two installers that both ask for a room, a width and a photo may get the same form: their own words carry it.
    expect(run({}, ALDER, sellerText, ["Kitchen • 36 in • photo Add another window"]).eligible).toBe(true);
  });

  it("keeps an example to plain lines: nothing a page could run, no link", () => {
    expect(safeLines(["Kitchen • 36 in • photo", "<script>alert(1)</script>", "see https://evil.example", "  ", "Add another window"])).toEqual(["Kitchen • 36 in • photo", "Add another window"]);
  });

  it("a different offer: a worked split is checked in cents, and a wrong sum sinks the idea", () => {
    const studio = new Map([ev("o1", "We collect workshop fees at booking."), ev("o2", "Guest teachers receive 60% of each paid seat.")]);
    const seller = "I do payout reconciliation for workshop studios and can send a sample ledger for one class.";
    const idea = { title: "Show the teacher's share beside each paid seat", capability_quote: "payout reconciliation for workshop studios", evidence_refs: ["o1", "o2"], observation: "They collect workshop fees at booking and pay guest teachers 60% of each paid seat.", relevance: "A ledger can keep the booking date and the payout date beside each seat.", possible_use: "A sample sheet for one class that splits each paid seat into the teacher's share and the rest.", example: { kind: "worked_example", lines: ["With a 60% split, a $50 seat puts $30 in the teacher's column", "Booking date and payout date sit beside it"], inputs: ["60%", "paid seat", "booking"], has_sample_values: true }, possible_next_step: "Send a sample sheet for one class", unknowns: ["What a seat costs"], contrary: { refs: [], defeats: false, note: "" }, timing: { kind: "evergreen", event_date: "", ref: "" }, contact_role: "", judgement: ALDER_IDEA.judgement } as unknown as IdeaOutputT;
    const good = evaluateIdea({ idea, evidence: studio, sellerText: seller, now: NOW, peerExamples: [] });
    expect(good).toMatchObject({ eligible: true, example: { hasSampleValues: true } }); // $50 is nobody's price: a sample, labelled
    expect(wrongArithmetic(["With a 60% split, a $50 seat puts $30 in the teacher's column"])).toBeNull();
    expect(wrongArithmetic(["With a 60% split, a $50 seat leaves $20 for the studio"])).toBeNull();
    expect(wrongArithmetic(["12.5% of $80 is $10"])).toBeNull();
    expect(wrongArithmetic(["With a 60% split, a $50 seat puts $35 in the teacher's column"])).toMatch(/30\.00/);
    const bad = evaluateIdea({ idea: { ...idea, example: { ...idea.example, lines: ["With a 60% split, a $50 seat puts $35 in the teacher's column", "Booking date and payout date sit beside it"] } }, evidence: studio, sellerText: seller, now: NOW, peerExamples: [] });
    expect(bad.reasonCodes).toContain("wrong_arithmetic");
    // The bookkeeper's idea does not carry over to a seller of web design.
    expect(evaluateIdea({ idea, evidence: studio, sellerText: "I design websites for studios.", now: NOW, peerExamples: [] }).reasonCodes).toContain("outside_offer");
  });

  it("a date is a reason only when a page states it and it is still ahead", () => {
    const studio = new Map([ev("o1", "Saturday classes start 9 January 2027."), ev("o2", "Saturday groups are limited to 12 students."), ev("o3", "Our studio opened in January 2025.")]);
    const kits = "I supply labelled classroom kits for art studios, packed per class.";
    const base = { title: "A packing list for twelve places", capability_quote: "labelled classroom kits for art studios", evidence_refs: ["o1", "o2"], example: { kind: "checklist", lines: ["12 places, one labelled kit each", "Saturday group, starts 9 January"], inputs: ["12 students", "saturday"], has_sample_values: false }, possible_use: "A sample packing list for a Saturday group of 12 students.", observation: "Saturday classes start 9 January 2027 and groups are limited to 12 students.", relevance: "Kits are packed per class." };
    const at = (timing: IdeaOutputT["timing"], refs = ["o1", "o2"]) => evaluateIdea({ idea: { ...(ALDER_IDEA as unknown as IdeaOutputT), ...base, evidence_refs: refs, timing } as IdeaOutputT, evidence: studio, sellerText: kits, now: NOW, peerExamples: [] });
    expect(at({ kind: "dated", event_date: "2027-01-09", ref: "o1" })).toMatchObject({ eligible: true, rubric: { timing: { score: 2 } }, timing: { kind: "dated", eventDate: "2027-01-09" } });
    expect(at({ kind: "evergreen", event_date: "", ref: "" })).toMatchObject({ eligible: true, rubric: { timing: { score: 1 } } });
    // A launch of January 2025 is over in December 2026: reading the page today does not make it new.
    const stale = at({ kind: "dated", event_date: "2025-01-15", ref: "o3" });
    expect(stale.reasonCodes).toContain("stale_event");
    expect(stale.eligible).toBe(false);
    expect(fateOf(stale)).toBe("pass"); // not quietly turned into "any time"
    // A date no quote states, and a "change" seen in one reading of a page.
    expect(at({ kind: "dated", event_date: "2027-03-01", ref: "o2" }).reasonCodes).toContain("timing_unsupported");
    expect(at({ kind: "observed_change", event_date: "", ref: "" }).reasonCodes).toContain("timing_unsupported");
  });

  it("what speaks against an idea decides it: already offered is a pass, a contradiction is something to resolve", () => {
    const harbor = new Map([ev("o1", "Email photos for an estimate."), ev("o2", "Add each window's room, width and photo separately in our quote form.")]);
    const offered = run({ contrary: { refs: ["o2"], defeats: true, note: "Their quote form already takes each window's room, width and photo." } }, harbor);
    expect(offered.reasonCodes).toContain("already_offered");
    expect(fateOf(offered)).toBe("pass");
    expect(fateOf(run({ contrary: { refs: [], defeats: true, note: "Unclear." } }))).toBe("resolve");
  });

  it("offers the best idea and at most one that is really different", () => {
    const a = { title: "Keep each window's photo beside its width", idea: run({}) };
    const same = { title: "Keep each window's photo beside its width", idea: run({ possible_use: "One row per window." }) };
    const other = { title: "Send each estimate as a room-by-room email", idea: run({ example: { kind: "paragraph", lines: ["Kitchen, 36 inches, then the matching photo", "Bedroom, 48 inches, then its photo"], inputs: ["room", "photo", "width"], has_sample_values: true } }) };
    expect(rankIdeas([same, a]).map((x) => x.title)).toEqual([a.title]);
    expect(rankIdeas([a, same, other]).map((x) => x.title)).toEqual([a.title, other.title]);
    // Nothing to review: the one best-placed other idea is kept, so the reason is there to read.
    const weak = { title: "A portal", idea: run({ capability_quote: "a customer portal with online payments" }) };
    expect(rankIdeas([weak])).toEqual([weak]);
  });

  it("answers six questions separately: no address is not a bad fit, a public address is not permission", () => {
    const base = { ideas: [], modelSaidNo: false, modelReason: null, thin: false, stoppedForContact: false, email: null, emailSource: null, emailStatus: null, suppressed: false, excludedKind: false };
    const noEmail = assess({ ...base, stoppedForContact: true });
    expect(noEmail).toMatchObject({ fit: "unknown", route: "missing", permission: "unknown", recommendation: "resolve" });
    expect(legacyVerdict(noEmail)).toBe("no_contact");
    const good = assess({ ...base, ideas: [run({})], email: "office@aldershade.example", emailSource: "site", emailStatus: "valid" });
    expect(good).toMatchObject({ fit: "strong", evidence: "sufficient", route: "published", verification: "valid", permission: "unknown", recommendation: "review_idea" });
    expect(legacyVerdict(good)).toBe("qualified");
    expect(assess({ ...base, ideas: [run({})], email: "a@b.example", emailSource: "manual", emailStatus: "unchecked" })).toMatchObject({ route: "known", verification: "unchecked" });
    expect(assess({ ...base, ideas: [run({})], email: "a@b.example", emailSource: "site", emailStatus: "invalid" })).toMatchObject({ route: "unusable", verification: "invalid" });
    expect(assess({ ...base, ideas: [run({})], email: "a@b.example", emailSource: "site", emailStatus: "valid", suppressed: true })).toMatchObject({ permission: "blocked" });
    // An idea worth reviewing with no address: kept, and the address is what to resolve.
    expect(assess({ ...base, ideas: [run({})] })).toMatchObject({ fit: "strong", route: "missing", recommendation: "resolve" });
    const thin = assess({ ...base, thin: true, modelSaidNo: true, modelReason: "One line of text.", email: "info@kingsshades.example", emailSource: "site", emailStatus: "valid" });
    expect(thin).toMatchObject({ evidence: "thin", recommendation: "watch" });
    expect(legacyVerdict(thin)).toBe("insufficient_evidence");
    const no = assess({ ...base, modelSaidNo: true, modelReason: "They sell the same thing as the seller.", email: "a@b.example", emailSource: "site", emailStatus: "valid" });
    expect(no).toMatchObject({ fit: "excluded", recommendation: "pass", reason: "They sell the same thing as the seller." });
    expect(legacyVerdict(no)).toBe("not_a_fit");
  });
});
