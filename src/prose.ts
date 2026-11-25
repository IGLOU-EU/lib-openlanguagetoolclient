// SPDX-License-Identifier: LGPL-3.0-or-later
// Copyright (C) 2026 Adrien Kara

// What of a document is prose the user wrote. Code is not prose, is rarely in the language of the
// text and draws a false positive on nearly every line of it, and markup is read by nobody as
// words, so both are cut before the text leaves. What stays keeps its place in the document.

export type Syntax = "markdown" | "mdx" | "plaintext";

/** A text and where it starts in what it was cut from. */
export interface Slice {
  text: string;
  start: number;
}

interface Line {
  text: string;
  start: number;
  /** Where the line ends, before its line end. */
  end: number;
}

interface Range {
  start: number;
  end: number;
}

interface Fence {
  mark: string;
  size: number;
}

// The shapes below follow CommonMark and MDX, so that what a reader of the rendered page sees as
// code or markup is what is cut, and nothing a reader sees as text.
const FENCE = /^\s*(`{3,}|~{3,})(.*)$/;
const CLOSING_FENCE = /^\s*(`{3,}|~{3,})\s*$/;
const HTML_BLOCK = /^\s{0,3}<(?:!--|(pre|script|style|textarea)(?=[\s>]|$))/i;
const REFERENCE = /^\s{0,3}\[[^\]]+\]:/;
const LIST_ITEM = /^\s{0,3}(?:[-+*]|\d{1,9}[.)])(?:\s|$)/;
const STATEMENT = /^(?:import|export)\b/;
const PUNCTUATION = /[!-/:-@[-`{-~]/;
const URI = /[A-Za-z][A-Za-z0-9+.-]{1,31}:[^\s<>]*/;
const EMAIL =
  /[\w.!#$%&'*+/=?^`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?/;
const AUTOLINK = new RegExp(`<(?:${URI.source}|${EMAIL.source})>`, "y");
const TAG = /<(\/?)([A-Za-z][\w.:-]*)?/y;
const CODE_ELEMENT = /^(?:code|pre)$/i;

/** The paragraphs of a document, each as the slices of prose it holds, in the order of the text. */
export function paragraphsOf(text: string, syntax: Syntax): Slice[][] {
  const lines = linesOf(text);
  const runs =
    syntax === "plaintext"
      ? runsOf(lines)
      : markdownRunsOf(lines, syntax === "mdx");
  return runs
    .map((run) => partsOf(text, run, syntax !== "plaintext"))
    .filter((parts) => parts.length > 0);
}

// A document keeps the line ends it was saved with, so a CR before the LF is no part of the line.
function linesOf(text: string): Line[] {
  const lines: Line[] = [];
  let start = 0;
  for (const raw of text.split("\n")) {
    const content = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    lines.push({ text: content, start, end: start + content.length });
    start += raw.length + 1;
  }
  return lines;
}

function isBlank(line: string): boolean {
  return line.trim() === "";
}

/** Plain text has no syntax: a paragraph is a run of lines that are not blank. */
function runsOf(lines: Line[]): Range[] {
  const runs: Range[] = [];
  let current: Range | null = null;
  for (const line of lines) {
    if (isBlank(line.text)) {
      if (current !== null) runs.push(current);
      current = null;
    } else if (current === null) {
      current = { start: line.start, end: line.end };
    } else {
      current.end = line.end;
    }
  }
  if (current !== null) runs.push(current);
  return runs;
}

/** The paragraphs left once the code and markup that take whole lines are cut. */
function markdownRunsOf(lines: Line[], mdx: boolean): Range[] {
  const runs: Range[] = [];
  let current: Range | null = null;
  let fence: Fence | null = null;
  let awaited: string | null = null;
  let statement = false;
  let inList = false;

  const close = (): void => {
    if (current !== null) runs.push(current);
    current = null;
  };

  for (const line of lines.slice(frontMatterEnd(lines))) {
    if (fence !== null) {
      if (closes(line.text, fence)) fence = null;
      continue;
    }
    if (awaited !== null) {
      if (line.text.toLowerCase().includes(awaited)) awaited = null;
      continue;
    }
    if (isBlank(line.text)) {
      close();
      statement = false;
      continue;
    }
    if (statement) continue;

    const opened = fenceOf(line.text);
    if (opened !== null) {
      close();
      fence = opened;
      continue;
    }
    const html = HTML_BLOCK.exec(line.text);
    if (html !== null) {
      close();
      const end = html[1] === undefined ? "-->" : `</${html[1].toLowerCase()}>`;
      if (!line.text.toLowerCase().includes(end, html[0].length)) awaited = end;
      continue;
    }
    if (current !== null) {
      current.end = line.end;
      continue;
    }

    // What follows only opens a paragraph: in CommonMark none of it interrupts one.
    if (REFERENCE.test(line.text)) continue;
    if (mdx && STATEMENT.test(line.text)) {
      // An import or an export runs to the next blank line.
      statement = true;
      continue;
    }
    // MDX has no indented code, and a list item's own paragraphs are indented.
    if (!mdx && !inList && indentOf(line.text) >= 4) continue;
    inList = LIST_ITEM.test(line.text) || (inList && indentOf(line.text) > 0);
    current = { start: line.start, end: line.end };
  }
  close();
  return runs;
}

/** The first line after the front matter, which only the very start of a document can open. */
function frontMatterEnd(lines: Line[]): number {
  const delimiter = lines[0]?.text.replace(/[ \t]+$/, "");
  if (delimiter !== "---" && delimiter !== "+++") return 0;
  for (let index = 1; index < lines.length; index += 1) {
    if (lines[index]?.text.replace(/[ \t]+$/, "") === delimiter)
      return index + 1;
  }
  // Left open, it is no front matter: a lone --- is a thematic break.
  return 0;
}

function fenceOf(line: string): Fence | null {
  const found = FENCE.exec(line);
  if (found === null) return null;
  const [, run, info] = found;
  if (run === undefined || info === undefined) return null;
  // A backtick after a backtick fence makes the line inline code.
  if (run[0] === "`" && info.includes("`")) return null;
  return { mark: run.charAt(0), size: run.length };
}

function closes(line: string, fence: Fence): boolean {
  const run = CLOSING_FENCE.exec(line)?.[1];
  return run !== undefined && run[0] === fence.mark && run.length >= fence.size;
}

function indentOf(line: string): number {
  let columns = 0;
  for (const character of line) {
    if (character === " ") columns += 1;
    else if (character === "\t") columns += 4 - (columns % 4);
    else break;
  }
  return columns;
}

/** One paragraph as the slices left between the cuts, the blank ones dropped. */
function partsOf(text: string, run: Range, withSyntax: boolean): Slice[] {
  const paragraph = text.slice(run.start, run.end);
  const cuts = withSyntax ? inlineCutsOf(paragraph) : [];
  const parts: Slice[] = [];
  const bounds: [number, number][] = [
    ...cuts,
    [paragraph.length, paragraph.length],
  ];
  let from = 0;
  for (const [start, end] of bounds) {
    const piece = paragraph.slice(from, start);
    if (!isBlank(piece)) parts.push({ text: piece, start: run.start + from });
    from = end;
  }
  return parts;
}

/** The spans of a paragraph that are inline code, markup or link targets, left to right. */
function inlineCutsOf(text: string): [number, number][] {
  const cuts: [number, number][] = [];
  let at = 0;
  while (at < text.length) {
    const character = text[at];
    let cut: [number, number] | null = null;
    if (character === "\\" && PUNCTUATION.test(text[at + 1] ?? "")) {
      at += 2;
      continue;
    }
    if (character === "`") {
      const size = runOf(text, at);
      const close = closingRunOf(text, at + size, size);
      // A run nothing closes is text, all of it.
      if (close === -1) {
        at += size;
        continue;
      }
      cut = [at, close + size];
    } else if (character === "<") {
      const end = markupEnd(text, at);
      if (end !== -1) cut = [at, end];
    } else if (character === "]") {
      const end = targetEnd(text, at + 1);
      if (end !== -1) cut = [at + 1, end];
    }
    if (cut === null) {
      at += 1;
      continue;
    }
    cuts.push(cut);
    at = cut[1];
  }
  return cuts;
}

function runOf(text: string, at: number): number {
  let end = at;
  while (text[end] === "`") end += 1;
  return end - at;
}

function closingRunOf(text: string, from: number, size: number): number {
  let at = text.indexOf("`", from);
  while (at !== -1) {
    const run = runOf(text, at);
    if (run === size) return at;
    at = text.indexOf("`", at + run);
  }
  return -1;
}

/** Where a comment, an autolink or a tag opened at `at` ends, or -1 when none is. */
function markupEnd(text: string, at: number): number {
  if (text.startsWith("<!--", at)) {
    const close = text.indexOf("-->", at + 4);
    return close === -1 ? -1 : close + 3;
  }
  AUTOLINK.lastIndex = at;
  const autolink = AUTOLINK.exec(text);
  if (autolink !== null) return at + autolink[0].length;

  TAG.lastIndex = at;
  const tag = TAG.exec(text);
  if (tag === null) return -1;
  const [opening, slash, name] = tag;
  const after = at + opening.length;
  // A fragment, <> or </>, is the one tag with no name.
  if (name === undefined) return text[after] === ">" ? after + 1 : -1;
  if (!/[\s/>{]/.test(text[after] ?? "")) return -1;

  const end = tagEnd(text, after);
  if (
    end === -1 ||
    slash !== "" ||
    text[end - 2] === "/" ||
    !CODE_ELEMENT.test(name)
  )
    return end;
  // What a code element holds is code, so it goes with its tags.
  const closing = new RegExp(`</${name}\\s*>`, "ig");
  closing.lastIndex = end;
  const found = closing.exec(text);
  return found === null ? end : found.index + found[0].length;
}

// An MDX attribute is an expression that may hold quotes and brackets of its own, so a bracket
// only closes the tag outside of both.
function tagEnd(text: string, from: number): number {
  let depth = 0;
  let quote: string | null = null;
  for (let at = from; at < text.length; at += 1) {
    const character = text[at];
    if (quote !== null) {
      if (character === quote) quote = null;
    } else if (
      character === '"' ||
      character === "'" ||
      (depth > 0 && character === "`")
    ) {
      quote = character;
    } else if (character === "{") {
      depth += 1;
    } else if (character === "}") {
      depth = Math.max(0, depth - 1);
    } else if (character === ">" && depth === 0) {
      return at + 1;
    }
  }
  return -1;
}

/** Where the target after a link's text ends: a destination in parentheses, or a reference label. */
function targetEnd(text: string, at: number): number {
  if (text[at] === "[") {
    const close = text.indexOf("]", at + 1);
    return close === -1 ? -1 : close + 1;
  }
  if (text[at] !== "(") return -1;
  let depth = 0;
  for (let index = at; index < text.length; index += 1) {
    const character = text[index];
    if (character === "\\") {
      index += 1;
    } else if (character === "(") {
      depth += 1;
    } else if (character === ")") {
      depth -= 1;
      if (depth === 0) return index + 1;
    }
  }
  return -1;
}
