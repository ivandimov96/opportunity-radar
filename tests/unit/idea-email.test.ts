/**
 * The fixed checks on an email of the idea-first flow (src/lib/ideas/writer.ts): length and shape are
 * advice, what the email says is not. The older rule (45 to 75 words or refused) stays as it was for the
 * classic flow: tests/unit/email-contracts.test.ts holds it.
 */
import { describe, expect, it } from "vitest";
import { checkIdeaEmail, ideaPack, SUGGESTED_WORDS } from "@/lib/ideas/writer";
import { evaluateIdea } from "@/lib/ideas/policy";
import type { IdeaOutputT } from "@/lib/ideas/schema";
import { hasBlock, wordCount, type EmailText } from "@/lib/outreach/validate";
import { ALDER_EMAIL, ALDER_IDEA, SELLER } from "../fixtures/world";

const sellerText = `${SELLER.offer}\n${SELLER.offerResult}\nSend a one-screen sketch of the form`;
const data = evaluateIdea({ idea: ALDER_IDEA as unknown as IdeaOutputT, evidence: new Map([["o1", { ref: "o1", evidenceId: "ev1", quote: "Email a photo and the width of each window for an estimate.", sourceUrl: null }], ["o2", { ref: "o2", evidenceId: "ev2", quote: "Label each photo with the room name.", sourceUrl: null }]]), sellerText, now: new Date("2026-12-23T10:00:00Z"), peerExamples: [] });
const pack = ideaPack([{ ref: "q1", label: "their words", text: "Email a photo and the width of each window for an estimate.", quote: "Email a photo and the width of each window for an estimate.", sourceUrl: null, evidenceId: "ev1" }, { ref: "q2", label: "their words", text: "Label each photo with the room name.", quote: "Label each photo with the room name.", sourceUrl: null, evidenceId: "ev2" }], [], sellerText, { title: ALDER_IDEA.title, data });
const ctx = { pack, step: 0, others: [], senderSays: `${sellerText}\n${data.example.lines.join("\n")}` };
const claims = [{ text: ALDER_EMAIL.fact, factKeys: ["q2"] }, { text: ALDER_EMAIL.proposal, factKeys: ["idea"] }, { text: ALDER_EMAIL.seller, factKeys: ["seller"] }];
const email = (body: string, subject = ALDER_EMAIL.subject): EmailText => ({ subject, body, claims: claims.filter((c) => body.includes(c.text)) });
const good = ALDER_EMAIL.body("Hi Alder Shade Co. team,");
const blocks = (e: EmailText) => checkIdeaEmail(e, ctx).filter((i) => i.severity === "block").map((i) => i.code);
/** The reference email, cut or padded to `n` words with sentences that claim nothing. */
function ofLength(n: number): string {
  const filler = "It would sit on one screen. Each row would hold one window. The button adds the next row. Nothing else would change for your team. The request would still arrive by email. A second room works the same way. The order of the rows follows the order they were added. The form works on a phone as well.".split(" ");
  const words = good.split(/\s+/);
  if (n <= words.length) return `Hi Alder Shade Co. team,\n\nYou ask customers to label each window photo by room. ${"I'd put the room, width and photo in one row. Would a sketch help?".split(" ").slice(0, Math.max(0, n - 14)).join(" ")}`.trim();
  const extra = filler.slice(0, n - words.length).join(" ");
  return good.replace("\n\nI build", `\n\n${extra}\n\nI build`);
}

describe("the fixed checks of an idea email", () => {
  it("passes the reference email", () => {
    expect(blocks(email(good))).toEqual([]);
    expect(wordCount(good)).toBeGreaterThanOrEqual(SUGGESTED_WORDS.min);
  });

  it("length alone never holds a new email: 29, 45, 75, 79 and 95 words all pass, the long ones with advice", () => {
    for (const n of [29, 45, 75, 79, 95]) {
      const body = ofLength(n);
      const issues = checkIdeaEmail(email(body), ctx);
      expect({ n, words: wordCount(body), blocks: issues.filter((i) => i.severity === "block").map((i) => i.code) }).toMatchObject({ n, blocks: [] });
    }
    const long = checkIdeaEmail(email(ofLength(95)), ctx);
    expect(long.some((i) => i.severity === "warn" && /Optional/.test(i.message))).toBe(true);
  });

  it("an unsupported statement holds an email of any length", () => {
    expect(blocks(email(good.replace("You ask customers to label", "You only take estimate requests by email and ask customers to label")))).toContain("exclusive_claim");
    expect(blocks(email(`${good}\n\nYou're losing customers to slower replies.`)).length).toBeGreaterThan(0);
    expect(blocks(email(good.replace("by room.", "by room, and you have no online form.")))).toContain("absence_stated");
    // A number that is neither theirs, the seller's, nor a sample of the chosen example.
    expect(blocks(email(good.replace("Would you like a sketch?", "It saves 40% of the time. Would you like a sketch?")))).toContain("number_not_in_evidence");
    // A sample value of the chosen example is the seller's to use.
    expect(blocks(email(good.replace("in one row,", "in one row, say 36 in for the kitchen,")))).toEqual([]);
  });

  it("refuses what this flow never says: something attached, a stock opening, a meeting request, false familiarity, a fake thread", () => {
    expect(blocks(email(good.replace("Would you like a sketch?", "I've attached a sketch.")))).toContain("fabricated_artifact");
    expect(blocks(email(good.replace("You ask customers", "I noticed you ask customers")))).toContain("stock_opening");
    expect(blocks(email(good.replace("Would you like a sketch?", "Do you have 15 minutes this week?")))).toContain("meeting_request");
    expect(blocks(email(good.replace("You ask customers", "As a customer of yours, I saw you ask customers")))).toContain("false_familiarity");
    expect(blocks(email(good, "Re: Window estimates"))).toContain("subject_fake_thread");
    expect(blocks(email(good, ""))).toContain("subject_missing");
  });

  it("a claim that names evidence which is not in the pack is held", () => {
    expect(blocks({ subject: ALDER_EMAIL.subject, body: good, claims: [{ text: ALDER_EMAIL.fact, factKeys: ["q9"] }] })).toContain("claim_unsupported");
    expect(hasBlock(checkIdeaEmail(email(good), ctx))).toBe(false);
  });
});
