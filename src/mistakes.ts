// SPDX-License-Identifier: LGPL-3.0-or-later
// Copyright (C) 2026 Adrien Kara

// What a view of the mistakes needs that is not the editor: what one mistake is shown as, and which
// place in the list the reader is left on after a correction and after a change made behind them.
// Nothing here throws, because the view reads mistakes from a pass the text may have moved past.

/** The mark that says the extract was cut where it stands, one character a reader reads as such. */
export const ELLIPSIS = "…";

/** How much text an extract keeps on either side of the mistake, at most. */
export const CONTEXT = 30;

/**
 * One mistake as the view shows it. The three pieces are the text's own and carry no mark of their
 * own, so what is read in a row is what is found in the file. `opening` and `closing` are the mark,
 * empty on a side the line ended before the context did.
 */
export interface Extract {
  before: string;
  covered: string;
  after: string;
  /** How many characters the correction would touch. */
  characters: number;
  opening: string;
  closing: string;
}

/** What says two mistakes are the same one across a change of the text. */
export interface Identity {
  ruleId: string;
  /** The text the mistake covers. */
  text: string;
}

const NOTHING: Extract = {
  before: "",
  covered: "",
  after: "",
  characters: 0,
  opening: "",
  closing: "",
};

/** The text one mistake sits in, cut around it. Offsets are in UTF-16 code units of `text`. */
export function extractOf(
  text: string,
  mistake: { offset: number; length: number },
): Extract {
  const body = typeof text === "string" ? text : "";
  const offset = mistake?.offset;
  const length = mistake?.length;
  if (
    !Number.isInteger(offset) ||
    !Number.isInteger(length) ||
    offset < 0 ||
    length < 0
  ) {
    return { ...NOTHING };
  }
  if (offset + length > body.length) return { ...NOTHING };

  const end = offset + length;
  // Bounded by the line the mistake sits on, because a row shows one line, and an extract reaching
  // over a line end would read as one sentence where there may be two.
  const starts = lineStart(body, offset);
  const ends = lineEnd(body, end);
  const from = Math.max(starts, offset - CONTEXT);
  const to = Math.min(ends, end + CONTEXT);

  const covered = body.slice(offset, end);
  return {
    before: body.slice(from, offset),
    covered,
    after: body.slice(end, to),
    // Counted as a reader counts them: an offset is in UTF-16 code units, where an emoji is two.
    characters: [...covered].length,
    // Marked only where the context stopped the extract. A line that ended first left nothing out,
    // and a mark there would send the reader looking for words the text does not hold.
    opening: from > starts ? ELLIPSIS : "",
    closing: to < ends ? ELLIPSIS : "",
  };
}

/**
 * The place the reader is left on after the one at `resolved` was corrected. The corrected mistake
 * is gone and every one after it has moved up by one, so the place they were at is where the next
 * one now sits. Resolving the last one leaves the new last. A step of the arrow keys asks the same
 * question, a place bounded by what the list holds.
 *
 * Null when there is nothing left to stand on. A place that is no place reads as the first.
 */
export function placeAfter(
  resolved: number | null,
  remaining: number,
): number | null {
  if (!Number.isInteger(remaining) || remaining <= 0) return null;
  if (resolved === null || !Number.isInteger(resolved) || resolved < 0)
    return 0;
  return Math.min(resolved, remaining - 1);
}

/**
 * The place the reader is left on after a list rebuilt on its own, the text having changed while
 * they read it. They are held on the mistake itself wherever it moved to, and left where
 * placeAfter puts them once it is gone.
 *
 * Two mistakes are the same one when their rule and the text they cover are the same. The offsets
 * stay out of the comparison: a change anywhere before them moves them all, which is the very case
 * this exists for. One word flagged twice by one rule answers twice, and the nearer one wins.
 */
export function placeKept(
  standing: Identity | null,
  mistakes: readonly Identity[],
  was: number | null,
): number | null {
  const list = Array.isArray(mistakes) ? mistakes : [];
  const fallback = placeAfter(was, list.length);
  if (fallback === null || typeof standing?.text !== "string") return fallback;

  let found: number | null = null;
  for (const [at, mistake] of list.entries()) {
    if (mistake?.text !== standing.text || mistake?.ruleId !== standing.ruleId)
      continue;
    // Measured from the place the reader would land on anyway, which is where they stood whenever
    // the list still reaches that far.
    if (found === null || Math.abs(at - fallback) < Math.abs(found - fallback))
      found = at;
  }
  return found ?? fallback;
}

// CR, LF and CR LF all end a line, since a document keeps the line ends it was saved with.
function isLineEnd(character: string | undefined): boolean {
  return character === "\n" || character === "\r";
}

function lineStart(text: string, offset: number): number {
  let at = offset;
  while (at > 0 && !isLineEnd(text[at - 1])) at -= 1;
  return at;
}

function lineEnd(text: string, end: number): number {
  let at = end;
  while (at < text.length && !isLineEnd(text[at])) at += 1;
  return at;
}
