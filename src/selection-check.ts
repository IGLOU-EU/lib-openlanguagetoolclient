// SPDX-License-Identifier: LGPL-3.0-or-later
// Copyright (C) 2026 Adrien Kara

// The check of the texts the writer selected and asked to have read, whatever the file and whatever
// they hold: one document check over the spans of the document, read as plain text and joined in
// the order of the text, each span following the edits until one cuts across it. Its mistakes lead
// the list of the file.

import { readingOf, type Span } from "./blocks.js";
import { isCount } from "./correction.js";
import {
  type Check,
  createDocumentCheck,
  type Mistake,
  type PassOutcome,
  type Picture,
  type Replacement,
} from "./document-check.js";
import type { Settings } from "./settings.js";

/**
 * What joins the texts of two spans in what the inner check reads. A blank line ends a paragraph of
 * plain text, so no paragraph sent runs from one span into the next, no match covers what lies
 * between them, and nothing between them ever leaves.
 */
const SPAN_SEPARATOR = "\n\n";

/** One content change of the document, offsets counted in the text before the event. */
export interface Change {
  offset: number;
  length: number;
  text: string;
}

export interface SelectionCheckOptions {
  settings: Settings;
  check: Check;
  /** The whole document's text as it stands. */
  read: () => string;
  /** In any order. Only whole spans of some length are kept, sorted, those that overlap merged. */
  spans: readonly Span[];
  /** The language forced on the file, if any. */
  forced?: string | null;
}

export interface SelectionCheck {
  pass(): Promise<PassOutcome | null>;
  /**
   * The mistakes of the selection at document offsets, `text` being the whole document's text, the
   * same object while nothing changed.
   */
  picture(): Picture;
  /** The spans that still stand, in the order of the text. */
  spans(): Span[];
  /**
   * Hears of the content changes of one document event. A span an edit cut across or emptied goes
   * alone, and the others stay. False once no span stands: the check is then disposed and answers
   * nothing.
   */
  moved(changes: readonly Change[]): boolean;
  /**
   * Same contract as DocumentCheck.corrected, with document offsets and the document's text from
   * before the write, its spans read as plain text. Called after the write and after moved() heard
   * its change.
   */
  corrected(before: string, replacement: Replacement): void;
  forceLanguage(code: string | null): void;
  languageInForce(): string | null;
  dispose(): void;
}

/** The one list the editor and the view show of a file. */
export interface Listing {
  /** The selection's mistakes first, in the order of the text, then the file's own. */
  picture: Picture;
  /** How many of its mistakes lead as the selection's. */
  selected: number;
}

export function createSelectionCheck(
  options: SelectionCheckOptions,
): SelectionCheck {
  const { read } = options;
  // Empty once no selection stands, and from the start when none was given.
  let spans = spansOf(options.spans);
  let memo: {
    text: string;
    spans: readonly Span[];
    within: Picture;
    picture: Picture;
  } | null = null;

  const inner = createDocumentCheck({
    settings: options.settings,
    check: options.check,
    // What the writer selected is what they want read, so nothing of it is cut as code or markup.
    read: () => readingOf(joinedOf(piecesOf(read(), spans)), "plaintext"),
    forced: options.forced ?? null,
  });

  const stop = (): void => {
    spans = [];
    inner.dispose();
  };
  if (spans.length === 0) stop();

  return {
    pass: () => inner.pass(),

    picture() {
      const text = read();
      if (spans.length === 0) return { text, mistakes: [] };
      const within = inner.picture();
      if (
        memo !== null &&
        memo.text === text &&
        memo.spans === spans &&
        memo.within === within
      ) {
        return memo.picture;
      }
      const pieces = piecesOf(text, spans);
      const mistakes: Mistake[] = [];
      for (const mistake of within.mistakes) {
        // The blank line between two pieces keeps every block inside one of them, and a mistake
        // that is not is dropped rather than placed on words it was not found in.
        const piece = pieces.find(
          ({ start, text: piece }) =>
            mistake.offset >= start &&
            mistake.offset + mistake.length <= start + piece.length,
        );
        if (piece !== undefined) {
          mistakes.push({
            ...mistake,
            offset: piece.span.offset + mistake.offset - piece.start,
          });
        }
      }
      memo = { text, spans, within, picture: { text, mistakes } };
      return memo.picture;
    },

    spans: () => spans.map((span) => ({ ...span })),

    moved(changes) {
      if (spans.length === 0) return false;
      const kept = spans
        .map((span) => spanAfter(span, changes))
        .filter((span): span is Span => span !== null);
      if (kept.length === 0) {
        stop();
        return false;
      }
      // Replaced only for a change, so the picture stays the same object while nothing moved.
      if (!sameSpans(kept, spans)) spans = kept;
      return true;
    },

    corrected(before, replacement) {
      if (spans.length === 0 || typeof before !== "string") return;
      const { offset, length, value } = replacement ?? {};
      if (!isCount(offset) || !isCount(length) || typeof value !== "string")
        return;
      // The spans as they stood before the write, were the replacement inside the one at `at`: that
      // one shorter by what the write added, those after it back where they were. Outside every
      // span, no text the inner check reads changed, only its place. A deletion at an edge reads
      // the same from either side and is taken as inside: wrongly so, it only files a guess for a
      // paragraph the cache still answers for, and an answer always wins over a guess.
      const delta = value.length - length;
      const at = spans.findIndex(
        (span) =>
          offset >= span.offset &&
          offset + length <= span.offset + span.length - delta,
      );
      if (at === -1) return;
      const stood = spans.map((span, index) => {
        if (index < at) return span;
        if (index === at)
          return { offset: span.offset, length: span.length - delta };
        return { offset: span.offset - delta, length: span.length };
      });
      const pieces = piecesOf(before, stood);
      const piece = pieces[at];
      const span = stood[at];
      if (piece === undefined || span === undefined) return;
      inner.corrected(readingOf(joinedOf(pieces), "plaintext"), {
        offset: piece.start + offset - span.offset,
        length,
        value,
      });
    },

    forceLanguage: (code) => inner.forceLanguage(code),

    languageInForce: () => inner.languageInForce(),

    dispose: stop,
  };
}

/**
 * The span after the changes of one event, null when one of them cut across an edge of the span or
 * left it empty. Each change is weighed against the span as it was before the event, so the order
 * of the changes does not matter. An insertion at either edge lands outside the span.
 */
export function spanAfter(span: Span, changes: readonly Change[]): Span | null {
  if (!isSpan(span) || !Array.isArray(changes)) return null;
  const end = span.offset + span.length;
  let { offset, length } = span;
  for (const change of changes) {
    if (!isChange(change)) return null;
    const delta = change.text.length - change.length;
    const changeEnd = change.offset + change.length;
    if (changeEnd <= span.offset) offset += delta;
    else if (change.offset >= end) continue;
    else if (change.offset >= span.offset && changeEnd <= end) length += delta;
    else return null;
  }
  return length > 0 ? { offset, length } : null;
}

/**
 * The list of a file with the mistakes of its selection leading, without the mistakes of the file
 * the selection lists exactly. The objects are those handed in, which the view finds its rows by.
 */
export function listingOf(file: Picture, selection: Picture | null): Listing {
  if (selection === null) return { picture: file, selected: 0 };
  const listed = new Set(selection.mistakes.map(identityOf));
  // Every offset of a picture counts in its text, and the file's would point at other words in
  // another one.
  const rest =
    file.text === selection.text
      ? file.mistakes.filter((mistake) => !listed.has(identityOf(mistake)))
      : [];
  return {
    picture: {
      text: selection.text,
      mistakes: [...selection.mistakes, ...rest],
    },
    selected: selection.mistakes.length,
  };
}

/** The text of one span, and where it starts in the joined text the inner check reads. */
interface Piece {
  span: Span;
  text: string;
  start: number;
}

// Laid out from the texts as sliced, so the places always match what the inner check was handed.
function piecesOf(text: string, spans: readonly Span[]): Piece[] {
  let start = 0;
  return spans.map((span) => {
    const piece = {
      span,
      text: text.slice(span.offset, span.offset + span.length),
      start,
    };
    start += piece.text.length + SPAN_SEPARATOR.length;
    return piece;
  });
}

function joinedOf(pieces: readonly Piece[]): string {
  return pieces.map((piece) => piece.text).join(SPAN_SEPARATOR);
}

/**
 * The spans worth checking: whole ones of some length, in the order of the text, those that overlap
 * merged since a text is read once. Spans that only touch stay two, as the writer drew them.
 */
function spansOf(given: unknown): Span[] {
  if (!Array.isArray(given)) return [];
  const sorted = given
    .filter((span): span is Span => isSpan(span) && span.length > 0)
    .map(({ offset, length }) => ({ offset, length }))
    .sort((a, b) => a.offset - b.offset);
  const merged: Span[] = [];
  for (const span of sorted) {
    const last = merged.at(-1);
    if (last !== undefined && span.offset < last.offset + last.length) {
      last.length =
        Math.max(last.offset + last.length, span.offset + span.length) -
        last.offset;
    } else {
      merged.push(span);
    }
  }
  return merged;
}

function sameSpans(a: readonly Span[], b: readonly Span[]): boolean {
  return (
    a.length === b.length &&
    a.every(
      (span, index) =>
        span.offset === b[index]?.offset && span.length === b[index]?.length,
    )
  );
}

function identityOf(mistake: Mistake): string {
  return JSON.stringify([mistake.offset, mistake.length, mistake.ruleId]);
}

function isSpan(value: unknown): value is Span {
  if (typeof value !== "object" || value === null) return false;
  const { offset, length } = value as Record<string, unknown>;
  return isCount(offset) && isCount(length);
}

function isChange(value: unknown): value is Change {
  if (typeof value !== "object" || value === null) return false;
  const { offset, length, text } = value as Record<string, unknown>;
  return isCount(offset) && isCount(length) && typeof text === "string";
}
