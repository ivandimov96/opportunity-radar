/**
 * Evidence: the exact words on a page that a fact rests on (the migration brief, Phase 5).
 *
 * - The source is the page's human-readable text as extracted deterministically from the delivered HTML
 *   (`pages.text`, src/lib/research/html.ts), never a generated summary. A page row is one version of a page:
 *   written once, never changed (the database refuses an update), with a digest of that text.
 * - A quote is accepted only when it can be found in that text. It may differ from the source in the ways a
 *   copy differs without changing a word: runs of white space, and typographic variants of quote marks,
 *   apostrophes and dashes. Case, spelling, accents and every other character must match.
 * - What is stored is the slice of the SOURCE, not the model's rendering of it: original punctuation, case,
 *   language and accents, with where it sits.
 * - Positions: `start` inclusive, `end` exclusive, counted in UTF-16 code units of the page's text exactly as
 *   stored (what String.prototype.slice takes). `text.slice(start, end) === quote`, always.
 * - Before evidence is used again (an email is written), it is checked again: the page version is still
 *   there, its digest is the one recorded, and the slice still equals the quote.
 */
import { createHash } from "node:crypto";

/** Bumped when the way text is extracted from HTML changes: positions are only comparable within one version. */
export const EXTRACTION_VERSION = "cheerio-text-2";
export const MIN_QUOTE_CHARS = 6;
export const MAX_QUOTE_CHARS = 400;

export const textDigest = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex");

/** One character as it is compared: typographic variants of the same mark are one mark; nothing else is folded. */
function fold(ch: string): string {
  if (/[‘’‚′`´]/.test(ch)) return "'";
  if (/[“”„″]/.test(ch)) return '"';
  if (/[‐‑‒–—−]/.test(ch)) return "-";
  return ch;
}
const isSpace = (ch: string) => /\s/.test(ch) || ch === " ";

/** The text with white-space runs as one space and marks folded, and for each kept character where it sits in the original. */
function comparable(text: string): { folded: string; at: number[] } {
  let folded = "";
  const at: number[] = [];
  let pendingSpace = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (isSpace(ch)) {
      pendingSpace = folded.length > 0;
      continue;
    }
    if (pendingSpace) {
      folded += " ";
      at.push(i); // the space stands just before this character; never used as a slice boundary
      pendingSpace = false;
    }
    folded += fold(ch);
    at.push(i);
  }
  return { folded, at };
}

export interface LocatedQuote {
  start: number;
  end: number;
  /** The source's own characters between start and end. */
  quote: string;
}

/**
 * Where a quote sits in a page's text, or null when it is not there. A quote that occurs more than once is
 * placed at its first occurrence (the same words, whichever place is meant).
 */
export function locateQuote(candidate: string, sourceText: string): LocatedQuote | null {
  const wanted = comparable(candidate.trim().replace(/^["'“”‘’]+|["'“”‘’]+$/g, "").replace(/^(\.\.\.|…)\s*|\s*(\.\.\.|…)$/g, "")).folded;
  if (wanted.length < MIN_QUOTE_CHARS) return null;
  const source = comparable(sourceText);
  const hit = source.folded.indexOf(wanted);
  if (hit < 0) return null;
  const start = source.at[hit];
  const end = source.at[hit + wanted.length - 1] + 1;
  const quote = sourceText.slice(start, end);
  if (quote.length > MAX_QUOTE_CHARS * 2) return null; // a "quote" that spans a page of white space is not a quote
  return { start, end, quote };
}

export type EvidenceState = "valid" | "missing_page" | "changed_page" | "moved";

/** Whether a stored piece of evidence still says what it said: the slice of the page's text equals the quote. */
export function checkEvidence(evidence: { quote: string; startOffset: number; endOffset: number; textDigest: string }, page: { text: string | null; textDigest: string | null } | null | undefined): EvidenceState {
  if (!page || page.text == null) return "missing_page";
  if ((page.textDigest ?? textDigest(page.text)) !== evidence.textDigest || textDigest(page.text) !== evidence.textDigest) return "changed_page";
  return page.text.slice(evidence.startOffset, evidence.endOffset) === evidence.quote ? "valid" : "moved";
}
