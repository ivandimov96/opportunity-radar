import { describe, expect, it } from "vitest";
import { buildInvestigationInput } from "@/lib/ai/investigate";
import { buildOutreachInput } from "@/lib/ai/outreach";
import { FIRST_EMAIL_EXAMPLE, investigateSystem, OUTREACH_SYSTEM } from "@/lib/ai/prompts";
import { getPlaybook } from "@/lib/industries";
import { parseOffers } from "@/lib/offers";
import { checkEmailText, wordCount } from "@/lib/outreach/validate";
import { describeFilters, parseSearchForm } from "@/lib/search-input";
import { sellerForResearch, sellerOf } from "@/lib/seller";
import { DEFAULT_SETTINGS, offersOf } from "@/lib/settings";

const CARE = { id: "care", name: "Website care plan", offer: "A monthly plan: we keep your website updated, backed up and fast.", result: "A website that never goes down.", kind: "service" as const, firstStep: "quote" as const, fitSigns: "An old copyright year in the footer.", proof: "" };
const profile = { ...DEFAULT_SETTINGS, senderName: "Nell Harbour", offer: "I build booking tools and websites for clinics.", offerResult: "Bookings that no longer need a phone call.", offerKind: "software" as const, firstStep: "example" as const, fitSigns: "They take bookings by phone.", proofPoints: "Built the booking page of a dental clinic.", targetKinds: ["dentists"], offers: [CARE] };

describe("offers: several things to sell, and a search for one of them (D76)", () => {
  it("keeps only offers with a name and a real description, and never lets one take the main offer's id", () => {
    const kept = parseOffers(JSON.stringify([CARE, { id: "main", name: "Hosting", offer: "We host websites for small firms on fast servers." }, { name: "No description", offer: "x" }, { name: "", offer: "A full sentence about something we sell." }]));
    expect(kept.map((o) => o.name)).toEqual(["Website care plan", "Hosting"]);
    expect(kept[1].id).not.toBe("main");
    expect(kept[0]).toMatchObject({ kind: "service", firstStep: "quote" });
    expect(parseOffers("not json")).toEqual([]);
    expect(parseOffers([{ ...CARE, kind: "nonsense", firstStep: "nonsense" }])[0]).toMatchObject({ kind: "", firstStep: "" });
  });

  it("lists the main offer first, and describes the seller for the offer a business was found for", () => {
    expect(offersOf(profile).map((o) => [o.id, o.name])).toEqual([["main", "Main offer"], ["care", "Website care plan"]]);
    const main = sellerOf(profile);
    expect(main).toMatchObject({ offerId: "main", kind: "software", firstStep: "example", buildsSoftware: true });
    const care = sellerOf(profile, "care");
    expect(care).toMatchObject({ offerId: "care", offerName: "Website care plan", kind: "service", firstStep: "quote", result: "A website that never goes down.", fitSigns: "An old copyright year in the footer." });
    // What the offer leaves empty comes from the profile; who is sold to always does.
    expect(care.proof).toBe("Built the booking page of a dental clinic.");
    expect(care.sellsTo).toEqual(["dentists"]);
    expect(sellerForResearch(care)).toContain("- What kind of offer it is: a service the seller carries out for the business");
    // An offer that was removed since falls back to the main one.
    expect(sellerOf(profile, "gone").offerId).toBe("main");
  });

  it("carries the offer and what to look for from the search form into the search", () => {
    const fd = new FormData();
    for (const [k, v] of Object.entries({ industry: "auto_repair", city: "Austin", region: "TX", country: "US", providers: "google_maps", offerId: "care", lookFor: "  Sites with an   old copyright year. " })) fd.append(k, v);
    const r = parseSearchForm(fd);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.filters).toMatchObject({ offerId: "care", lookFor: "Sites with an old copyright year." });
    expect(describeFilters({ filters: r.filters, requireWebsite: false, autoInvestigate: true, industry: "auto_repair" })).toContain("research looks for: Sites with an old copyright year.");
    // The main offer and no focus leave the search as it always was.
    fd.set("offerId", "main");
    fd.set("lookFor", "");
    const plain = parseSearchForm(fd);
    expect(plain.ok && "offerId" in plain.filters).toBe(false);
    expect(plain.ok && "lookFor" in plain.filters).toBe(false);
  });

  it("tells the research and the writer what the search was looking for, and the writer what kind of offer it is", () => {
    const research = buildInvestigationInput({ name: "Idea Dental" }, [], [], { focus: "Sites with an old copyright year." });
    expect(research).toContain("What the seller asked to look for in the businesses of this search, in the seller's own words: Sites with an old copyright year.");
    expect(buildInvestigationInput({ name: "Idea Dental" }, [], [], {})).not.toContain("asked to look for");
    expect(investigateSystem(getPlaybook("generic"), sellerOf(profile, "care"))).toContain("check the pages for exactly that before anything else");
    const base = { business: { id: "b1", name: "Idea Dental" }, greeting: "Hi Idea Dental team,", opportunity: { title: "T", problemHypothesis: "P", proposedSolution: "S", whyRelevant: null, components: [], validationQuestions: [] }, pack: { verified: [], notSeen: [], haystack: "" } as never, others: [], step: 0 as const };
    const input = buildOutreachInput({ ...base, sender: { name: "Nell", company: "", offer: CARE.offer, kind: "service", bookingLink: "", voiceSamples: "" }, focus: "Sites with an old copyright year." });
    expect(input).toContain("Kind of offer: a service the seller carries out for the business.");
    expect(input).toContain("What the sender asked the research to look for in this company: Sites with an old copyright year.");
  });
});

describe("the stricter first email (outreach-15)", () => {
  const pack = { verified: [], notSeen: [], haystack: "" } as never;
  const check = (body: string, step = 0) => checkEmailText({ subject: "An idea for your rooms", body, claims: [] }, { pack, step, others: [] }).map((i) => `${i.severity}:${i.code}`);

  it("shows the writer one example that keeps to its own limits, and refuses an email that copies it", () => {
    expect(OUTREACH_SYSTEM).toContain(FIRST_EMAIL_EXAMPLE);
    expect(wordCount(FIRST_EMAIL_EXAMPLE)).toBeLessThanOrEqual(75);
    expect(check(FIRST_EMAIL_EXAMPLE)).toEqual(["block:copies_example"]);
  });

  it("holds back how-I-found-you openings, advert words and pressure", () => {
    const good = "Hi Idea Dental team,\n\nYour site says the practice opens at eight each weekday.\n\nI'm Nell from Quay Cleaning. We would clean the treatment rooms and the waiting area before that. Your first patient of the day would walk into a room that is ready.\n\nCould I send a rough price?";
    expect(check(good)).toEqual([]);
    expect(check(good.replace("Your site says", "I came across your website and saw that"))).toContain("block:stock_phrase");
    expect(check(good.replace("We would clean", "We would seamlessly clean"))).toContain("block:stock_phrase");
    expect(check(good.replace("Could I send a rough price?", "Spots are filling, so could I send a price?"))).toContain("block:pressure");
  });

  it("wants short sentences that are about them", () => {
    const long = "Hi Idea Dental team,\n\nYour site says the practice opens at eight each weekday, which means the rooms have to be cleaned the evening before or very early in the morning by someone who has a key.\n\nCould I send a rough price?";
    expect(check(long)).toContain("block:long_sentence");
    const mine = "Hi Idea Dental team,\n\nI saw your hours. I'm Nell from Quay Cleaning. We clean practices in the evening. We would clean yours after you close each day.\n\nCould I send a rough price?";
    expect(check(mine)).toContain("warn:about_sender");
  });
});
