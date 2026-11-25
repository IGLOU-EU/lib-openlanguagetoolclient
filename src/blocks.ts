// SPDX-License-Identifier: LGPL-3.0-or-later
// Copyright (C) 2026 Adrien Kara

// The paragraphs a check is remembered by, the chunks they travel in, and the way back from an
// offset the server gave to an offset in the document. A paragraph is keyed by the prose it sends,
// so an edited one is a miss and an untouched one a hit, and a keystroke costs one paragraph.

import { paragraphsOf, type Slice, type Syntax } from "./prose.js";

/**
 * What joins the parts of a paragraph where code was cut, and the paragraphs of a chunk. The server
 * reads a line break as a space, where two spaces glued together read as a typo of the user's.
 */
export const SEPARATOR = "\n";

/** A paragraph: the prose it sends, and where each part of it sits in the document. */
export interface Block {
  /** The parts joined by SEPARATOR: what the server is sent, and what the cache is keyed by. */
  text: string;
  parts: Slice[];
}

/** What one request carries: texts joined by SEPARATOR, each part's start counted in the chunk. */
export interface Chunk {
  text: string;
  parts: Slice[];
}

/** A span of text, in UTF-16 code units, as the server counts. */
export interface Span {
  offset: number;
  length: number;
}

export function blocksOf(text: string, syntax: Syntax): Block[] {
  return paragraphsOf(text, syntax).map((parts) => ({
    text: joined(parts.map((part) => part.text)).text,
    parts,
  }));
}

/**
 * The text of a document as it stands and where its prose is, read by the add-on, which alone knows
 * what of its document is prose. For one text an add-on always answers the same blocks, so what is
 * drawn from them holds for as long as the text is the same.
 */
export interface Reading {
  readonly text: string;
  readonly blocks: readonly Block[];
}

/** The reading of a text written in one of the syntaxes the library knows. */
export function readingOf(text: string, syntax: Syntax): Reading {
  return { text, blocks: blocksOf(text, syntax) };
}

/**
 * Groups texts into the chunks a request can carry. A text longer than the limit on its own gets
 * an oversized chunk of one: dropping what the user wrote would be worse than letting the server
 * refuse it and name the limit.
 */
export function chunkBlocks(texts: readonly string[], limit: number): Chunk[] {
  const groups: string[][] = [];
  let length = 0;
  for (const text of texts) {
    const current = groups.at(-1);
    if (
      current === undefined ||
      length + SEPARATOR.length + text.length > limit
    ) {
      groups.push([text]);
      length = text.length;
    } else {
      current.push(text);
      length += SEPARATOR.length + text.length;
    }
  }
  return groups.map(joined);
}

/**
 * Files the matches of a joined text under the parts it was made of. Every part gets its entry,
 * because a paragraph found clean is a paragraph never asked about again. A match straddling two
 * parts or falling on a separator belongs to neither and is dropped: filed under either one it
 * would mark text it does not cover. The matches are copies.
 */
export function splitMatches<M extends Span>(
  matches: readonly M[],
  parts: readonly Slice[],
): { text: string; matches: M[] }[] {
  return parts.map((part) => {
    const end = part.start + part.text.length;
    const inside = matches.filter(
      (match) =>
        match.offset >= part.start && match.offset + match.length <= end,
    );
    return {
      text: part.text,
      matches: inside.map((match) => ({
        ...match,
        offset: match.offset - part.start,
      })),
    };
  });
}

/** The texts the cache holds no answer for, without a repeat: two identical paragraphs ask once. */
export function missingBlocks(
  blocks: readonly Block[],
  cache: ReadonlyMap<string, unknown>,
): string[] {
  return [
    ...new Set(
      blocks
        .filter((block) => !cache.has(block.text))
        .map((block) => block.text),
    ),
  ];
}

/**
 * The matches known for these blocks, each placed at its offset in the document. The fallback is
 * asked about a block only when the cache holds nothing for it, so an answer always wins over a
 * guess made while waiting for one. The matches are copies, because the same paragraph lands
 * elsewhere as soon as anything above it changes.
 */
export function matchesForBlocks<M extends Span>(
  blocks: readonly Block[],
  cache: ReadonlyMap<string, readonly M[]>,
  fallback?: ReadonlyMap<string, readonly M[]>,
): M[] {
  const placed: M[] = [];
  for (const block of blocks) {
    const known = cache.has(block.text)
      ? cache.get(block.text)
      : fallback?.get(block.text);
    if (known === undefined) continue;
    splitMatches(known, layoutOf(block)).forEach((entry, index) => {
      const part = block.parts[index];
      if (part === undefined) return;
      for (const match of entry.matches)
        placed.push({ ...match, offset: match.offset + part.start });
    });
  }
  return placed;
}

/**
 * The first match covering an offset. A span stops before its end, so a position exactly where a
 * match ends is on the next word.
 */
export function matchAt<M extends Span>(
  matches: readonly M[],
  offset: number,
): M | null {
  if (!Number.isFinite(offset)) return null;
  return (
    matches.find(
      (match) => offset >= match.offset && offset < match.offset + match.length,
    ) ?? null
  );
}

/**
 * The block an offset of the document falls in, and the same offset counted in the block's text.
 * Nothing was sent for what lies between two blocks or in the code a paragraph holds, so nothing
 * can be corrected there.
 */
export function blockAt(
  blocks: readonly Block[],
  offset: number,
): { block: Block; offset: number } | null {
  if (!Number.isFinite(offset)) return null;
  for (const block of blocks) {
    const layout = layoutOf(block);
    for (const [index, part] of block.parts.entries()) {
      const placed = layout[index];
      if (placed === undefined) continue;
      if (offset >= part.start && offset < part.start + part.text.length) {
        return { block, offset: placed.start + offset - part.start };
      }
    }
  }
  return null;
}

/**
 * One block's matches after a span of its text was replaced. What follows the span moves by the
 * difference in length. A match touching the span is dropped, the corrected one included: the
 * text it was measured against is gone, and its replacements would rewrite a word nobody asked
 * about. Copies, in the order given, and nothing for arguments that describe no replacement.
 */
export function afterReplacement<M extends Span>(
  matches: readonly M[],
  offset: number,
  length: number,
  value: string,
): M[] {
  if (!Array.isArray(matches) || typeof value !== "string") return [];
  if (
    !Number.isFinite(offset) ||
    offset < 0 ||
    !Number.isFinite(length) ||
    length < 0
  )
    return [];

  const shift = value.length - length;
  const kept: M[] = [];
  for (const match of matches) {
    if (match.offset + match.length <= offset) kept.push({ ...match });
    else if (match.offset >= offset + length)
      kept.push({ ...match, offset: match.offset + shift });
  }
  return kept;
}

/**
 * The cache reduced to the given blocks. Every edit of a paragraph leaves its previous text
 * behind, and without this the cache would grow with the session instead of the document.
 */
export function prune<V>(
  cache: ReadonlyMap<string, V>,
  blocks: readonly Block[],
): Map<string, V> {
  const kept = new Map<string, V>();
  for (const block of blocks) {
    const known = cache.get(block.text);
    if (known !== undefined) kept.set(block.text, known);
  }
  return kept;
}

/** Texts joined by SEPARATOR, each with where it starts in the result. */
function joined(texts: readonly string[]): Chunk {
  const parts: Slice[] = [];
  let start = 0;
  for (const text of texts) {
    parts.push({ text, start });
    start += text.length + SEPARATOR.length;
  }
  return { text: texts.join(SEPARATOR), parts };
}

/** Where each part of a block starts in the block's own text. */
function layoutOf(block: Block): Slice[] {
  return joined(block.parts.map((part) => part.text)).parts;
}
