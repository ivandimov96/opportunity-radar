import { describe, expect, it } from "vitest";
import { MAX_SIGNS, joinSigns, parseSigns, suggestedSigns } from "@/lib/fit-signs";
import { refusal, tidy } from "@/lib/profile-rules";

describe("signs of a business worth writing to", () => {
  it("reads a stored text as a list, by line or by sentence, without repeats", () => {
    expect(parseSigns("They are hiring. They have several sites.\nthey are hiring\n\n  four or more chairs ")).toEqual(["They are hiring.", "They have several sites.", "Four or more chairs."]);
    expect(parseSigns("")).toEqual([]);
    expect(parseSigns(Array.from({ length: 20 }, (_, i) => `Sign number ${i}.`).join("\n"))).toHaveLength(MAX_SIGNS);
  });

  it("stores the list one sign per line, in a form the profile accepts", () => {
    const text = joinSigns(["They take bookings by phone.", "they show their prices"]);
    expect(text).toBe("They take bookings by phone.\nThey show their prices.");
    expect(refusal("fitSigns", tidy("fitSigns", text))).toBeNull();
    expect(joinSigns([])).toBe("");
  });

  it("offers the signs of the kind of seller first, then those of the kind of offer, then the ones that suit anyone", () => {
    const cleaner = suggestedSigns("cleaning", "service");
    expect(cleaner[0]).toBe("They receive customers or patients on the premises.");
    expect(cleaner).toContain("They are hiring or growing.");
    expect(new Set(cleaner).size).toBe(cleaner.length);
    expect(cleaner.length).toBeLessThanOrEqual(9);
    // Nobody chosen and nothing said about the offer: still something to tick.
    expect(suggestedSigns("", "")).toEqual(["They have many reviews.", "They show their prices.", "A person is named as the owner or manager."]);
    expect(suggestedSigns(null, "software")[0]).toBe("They take bookings or price requests by phone.");
  });
});
