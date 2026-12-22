/**
 * A quote is the page's own words at a known place, or it is nothing: exact matching, positions, and the
 * check that is run again before evidence is used.
 */
import { describe, expect, it } from "vitest";
import { checkEvidence, locateQuote, textDigest } from "@/lib/research/evidence";

const PAGE = "Über uns\n\nWir   reparieren Fahrräder seit 1998 – auch E‑Bikes.\nRufen Sie uns an: „Termin nach Vereinbarung“.\n  Café Müller's Werkstatt, geöffnet Mo–Fr.";

describe("locating a quote", () => {
  it("finds the page's own words and gives back the source's slice, with its place", () => {
    const at = locateQuote("Wir reparieren Fahrräder seit 1998", PAGE)!;
    // White space on the page is the page's: three spaces here, kept as they are.
    expect(at.quote).toBe("Wir   reparieren Fahrräder seit 1998");
    expect(PAGE.slice(at.start, at.end)).toBe(at.quote);
    expect(at.start).toBe(PAGE.indexOf("Wir"));
  });

  it("treats typographic variants of one mark as that mark, and keeps the source's own characters", () => {
    const quotes = locateQuote('"Termin nach Vereinbarung"', PAGE)!;
    expect(quotes.quote).toBe("Termin nach Vereinbarung");
    const dash = locateQuote("seit 1998 - auch E-Bikes", PAGE)!;
    expect(dash.quote).toBe("seit 1998 – auch E‑Bikes");
    const apostrophe = locateQuote("Café Müller’s Werkstatt", PAGE)!;
    expect(apostrophe.quote).toBe("Café Müller's Werkstatt");
    for (const at of [quotes, dash, apostrophe]) expect(PAGE.slice(at.start, at.end)).toBe(at.quote);
  });

  it("refuses anything that is not there word for word: another case, a missing accent, a paraphrase, a shortened middle", () => {
    expect(locateQuote("wir reparieren fahrräder", PAGE)).toBeNull();
    expect(locateQuote("Wir reparieren Fahrrader seit 1998", PAGE)).toBeNull();
    expect(locateQuote("Cafe Müller's Werkstatt", PAGE)).toBeNull();
    expect(locateQuote("Wir reparieren seit 1998 Fahrräder", PAGE)).toBeNull();
    expect(locateQuote("Wir reparieren Fahrräder … auch E-Bikes", PAGE)).toBeNull();
    expect(locateQuote("We repair bicycles since 1998", PAGE)).toBeNull();
    // Too short to be evidence of anything.
    expect(locateQuote("uns", PAGE)).toBeNull();
  });

  it("counts positions the way the text is sliced, also after characters outside the basic plane", () => {
    const page = "Offen 😀 täglich: 𝟵–𝟭𝟴 Uhr. Wir liefern kostenlos im Umkreis von zehn Kilometern.";
    const at = locateQuote("Wir liefern kostenlos im Umkreis von zehn Kilometern.", page)!;
    expect(page.slice(at.start, at.end)).toBe("Wir liefern kostenlos im Umkreis von zehn Kilometern.");
    expect(at.end).toBe(page.length);
  });
});

describe("checking evidence again", () => {
  const at = locateQuote("Termin nach Vereinbarung", PAGE)!;
  const ev = { quote: at.quote, startOffset: at.start, endOffset: at.end, textDigest: textDigest(PAGE) };

  it("holds while the page version is the one the quote was taken from", () => {
    expect(checkEvidence(ev, { text: PAGE, textDigest: textDigest(PAGE) })).toBe("valid");
  });

  it("does not hold when the page is gone, its text is another one, or the words are not at their place", () => {
    expect(checkEvidence(ev, null)).toBe("missing_page");
    expect(checkEvidence(ev, { text: null, textDigest: null })).toBe("missing_page");
    const edited = PAGE.replace("nach Vereinbarung", "nur mit Voranmeldung");
    expect(checkEvidence(ev, { text: edited, textDigest: textDigest(edited) })).toBe("changed_page");
    // A stored digest that claims the old text while the text is another one is caught too.
    expect(checkEvidence(ev, { text: edited, textDigest: textDigest(PAGE) })).toBe("changed_page");
    expect(checkEvidence({ ...ev, startOffset: ev.startOffset + 1, endOffset: ev.endOffset + 1 }, { text: PAGE, textDigest: textDigest(PAGE) })).toBe("moved");
  });
});
