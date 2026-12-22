/**
 * The email's contracts, replayed through the real checks with fixed answers standing in for the model
 * (the migration brief, Phase 6). These prove what the code refuses whatever a model says; how well a model
 * writes is another question, answered only by running one.
 */
import { describe, expect, it } from "vitest";
import { compareWithWriter } from "@/lib/ai/outreach";
import { buildEvidencePack } from "@/lib/outreach/evidence";
import { checkEmailText, countWords, hasBlock, locateClaims } from "@/lib/outreach/validate";

/** The regression example: what the source says, and nothing more. */
const SOURCE = "Call us today to book your appointment.";
const observations = [{ ref: "o1", kind: "process", statement: "Customers can call to book an appointment.", evidenceQuote: SOURCE, sourceUrl: "https://shop.example/", evidenceId: "ev-1" }];
const facts = [{ key: "booking_tool", status: "not_found", value: null }];
const pack = buildEvidencePack(facts, observations, { supportingFactKeys: ["o1", "booking_tool"] });
const ctx = { pack, bookingLink: null, step: 0, others: [] as { subject: string; body: string; label: string }[] };

/** A first email of exactly `n` words around one statement about the business. */
function emailOf(statement: string, n = 55): { subject: string; body: string; claims: { text: string; factKeys: string[] }[] } {
  const frame = ["Hi Fernhill team,", `${statement}.`, "I'm Nell, and I build small booking pages for workshops.", "With one, a customer picks a time on their own and your desk sees it at once.", "Would a short example be useful?"];
  const have = countWords(frame.join("\n\n")).words;
  const pad = n - have;
  if (pad < 0) throw new Error(`the frame alone has ${have} words`);
  // Short sentences of plain words, as many words as are still wanted.
  const pool = "it sits beside the phone and changes nothing about your day setting it up takes one afternoon and you can try it for a month first".split(" ");
  const sentences: string[] = [];
  for (let i = 0; i < pad; i += 7) {
    const words = pool.slice(i % pool.length, (i % pool.length) + Math.min(7, pad - i));
    while (words.length < Math.min(7, pad - i)) words.push("too");
    sentences.push(`${words[0][0].toUpperCase()}${words[0].slice(1)} ${words.slice(1).join(" ")}`.trim() + ".");
  }
  const extra = sentences.length ? ` ${sentences.join(" ")}` : "";
  const body = [frame[0], frame[1], frame[2], `${frame[3]}${extra}`, frame[4]].join("\n\n");
  return { subject: "Booking by phone", body, claims: [{ text: statement, factKeys: ["o1"] }] };
}
const blocks = (e: ReturnType<typeof emailOf>) => checkEmailText(e, ctx).filter((i) => i.severity === "block").map((i) => i.code);

describe("length of a first email", () => {
  it("accepts 45 and 75 words and refuses 44 and 76", () => {
    for (const n of [45, 60, 75]) {
      const e = emailOf("Your site says customers can call to book", n);
      expect([n, countWords(e.body).words]).toEqual([n, n]);
      expect(blocks(e)).toEqual([]);
    }
    expect(blocks(emailOf("Your site says customers can call to book", 44))).toEqual(["too_short"]);
    expect(blocks(emailOf("Your site says customers can call to book", 76))).toEqual(["too_long"]);
  });

  it("counts what a reader would call a word, in the body as it is written, greeting included", () => {
    expect(countWords("Hi team,\n\nWe are open 24/7 — call the in-home desk at desk@shop.example.")).toEqual({ words: 12, certain: true });
    expect(countWords("  ")).toEqual({ words: 0, certain: true });
    // A language written without spaces is counted by its own segmentation, not as one long word.
    const japanese = countWords("こんにちは。予約はお電話でお願いします。");
    expect(japanese.certain).toBe(true);
    expect(japanese.words).toBeGreaterThan(4);
    // Without segmentation on the platform the count is not known: said, not guessed.
    expect(countWords("こんにちは。予約はお電話でお願いします。", null).certain).toBe(false);
    expect(checkEmailText({ ...emailOf("Your site says customers can call to book"), body: "こんにちは。予約はお電話でお願いします。" }, ctx).some((i) => i.code === "too_short")).toBe(true);
  });
});

describe("what may be said about the business (the regression example)", () => {
  it("lets through what the source says", () => {
    const e = emailOf("Your site says customers can call to book");
    expect(blocks(e)).toEqual([]);
    // The independent check, standing in: it lists the statement itself and names the evidence.
    expect(compareWithWriter([{ text: "Your site says customers can call to book", verdict: "supported", evidence: ["o1"] }], e, pack)).toEqual([]);
  });

  it("refuses the three things the source does not say, in code, whatever a model thinks of them", () => {
    const cases: [string, string][] = [
      ["You only take bookings by phone", "exclusive_claim"],
      ["You have no online booking", "absence_claim"],
      ["You lose appointments when the phone is busy", "unobserved_loss"],
    ];
    for (const [statement, code] of cases) {
      const e = emailOf(statement);
      const found = blocks(e);
      expect([statement, found.includes(code) || found.some((c) => /absence|not_seen|exclusive|loss/.test(c))]).toEqual([statement, true]);
      // A checker that wrongly calls it supported changes nothing: the fixed checks have already failed the email.
      const lenient = compareWithWriter([{ text: statement, verdict: "supported", evidence: ["o1"] }], e, pack);
      expect(hasBlock([...checkEmailText(e, ctx), ...lenient])).toBe(true);
    }
  });

  it("refuses them again on the checker's side when it does its work", () => {
    const e = emailOf("Your site says customers can call to book");
    const verdicts = compareWithWriter(
      [
        { text: "You only take bookings by phone", verdict: "overstated", evidence: ["o1"], note: "the page says customers can call, not that it is the only way" },
        { text: "You have no online booking", verdict: "unsupported", evidence: [], note: "not seen is not proof" },
        { text: "You lose appointments", verdict: "unsupported", evidence: [], note: "nothing read shows that" },
      ],
      e,
      pack,
    );
    expect(verdicts.map((i) => i.code)).toEqual(["overstated_statement", "unsupported_statement", "unsupported_statement"]);
    expect(verdicts.every((i) => i.severity === "block")).toBe(true);
  });

  it("does not take an offer for online booking as proof that the business needs it", () => {
    // The offer is the sender's; that they sell booking pages establishes nothing about the recipient.
    const e = emailOf("You need online booking");
    const checker = compareWithWriter([{ text: "You need online booking", verdict: "unsupported", evidence: [], note: "the sender's offer, not a fact about them" }], e, pack);
    expect(checker.map((i) => i.code)).toEqual(["unsupported_statement"]);
  });
});

describe("the checker's list against the writer's", () => {
  const e = emailOf("Your site says customers can call to book");
  it("refuses a statement the writer did not list, one whose evidence the two disagree on, and a pass that names no evidence", () => {
    expect(compareWithWriter([{ text: "The workshop has been open since 1998", verdict: "supported", evidence: ["o1"] }], e, pack).map((i) => i.code)).toEqual(["omitted_claim"]);
    const twoRefs = buildEvidencePack([{ key: "years_in_business", status: "verified", value: "Since 1998", evidenceQuote: "Family-owned since 1998", sourceUrl: "https://shop.example/" }, ...facts], observations, null);
    expect(compareWithWriter([{ text: "Your site says customers can call to book", verdict: "supported", evidence: ["years_in_business"] }], e, twoRefs).map((i) => i.code)).toEqual(["contradictory_claim"]);
    expect(compareWithWriter([{ text: "Your site says customers can call to book", verdict: "supported", evidence: [] }], e, pack).map((i) => i.code)).toEqual(["check_without_evidence"]);
    expect(compareWithWriter([{ text: "Your site says customers can call to book", verdict: "supported", evidence: ["made_up_ref"] }], e, pack).map((i) => i.code)).toEqual(["check_without_evidence"]);
    // A question or a guess asserts nothing and needs no evidence.
    expect(compareWithWriter([{ text: "Would customers use a page to pick a time?", verdict: "hypothesis", evidence: [] }], e, pack)).toEqual([]);
  });

  it("knows where each claim sits in the body, and refuses one that is not there", () => {
    const [placed] = locateClaims(e.body, e.claims);
    expect(e.body.slice(placed.start, placed.end)).toBe("Your site says customers can call to book");
    // Other white space between the same words is the same claim.
    const wrapped = locateClaims("Hi,\n\nYour site says customers\ncan call  to book.", [{ text: "Your site says customers can call to book" }])[0];
    expect(wrapped.start).toBe(5);
    expect(locateClaims(e.body, [{ text: "You answer every call within a minute" }])[0].start).toBeUndefined();
    expect(blocks({ ...e, claims: [{ text: "You answer every call within a minute", factKeys: ["o1"] }] })).toContain("claim_text");
  });
});

describe("a business that asks for the very thing that is offered (the second fixture)", () => {
  const REQUEST = "We are looking for someone to build us an online booking page this spring.";
  const askPack = buildEvidencePack([], [{ ref: "o1", kind: "process", statement: "They are looking for someone to build an online booking page.", evidenceQuote: REQUEST, sourceUrl: "https://shop.example/news", evidenceId: "ev-2" }], { supportingFactKeys: ["o1"] });
  it("may be told so, in their own words, and the checker agrees", () => {
    const e = emailOf("Your news page says you are looking for someone to build an online booking page");
    expect(checkEmailText(e, { ...ctx, pack: askPack }).filter((i) => i.severity === "block")).toEqual([]);
    expect(compareWithWriter([{ text: "you are looking for someone to build an online booking page", verdict: "supported", evidence: ["o1"] }], e, askPack)).toEqual([]);
  });
});
