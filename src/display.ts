// SPDX-License-Identifier: LGPL-3.0-or-later
// Copyright (C) 2026 Adrien Kara

// What an add-on shows of a mistake, as values it only puts into words: the choices of a correction
// and the explanation. Nothing here throws, because a mistake may come from a stale pass.

import type { Family } from "./families.js";
import { ELLIPSIS } from "./mistakes.js";

// A menu of twenty entries is unusable, and LanguageTool orders its replacements by likelihood,
// so what is cut is what was least likely anyway.
export const MAX_REPLACEMENTS = 5;
// A starting value for the title of a correction offered in a menu, to be checked on screen.
export const MESSAGE_LIMIT = 80;

/** Stands for one whitespace character, which a line would show as nothing. */
export const SPACE = "␣";
/** Stands for a deletion with no visible covered text to show in its place. */
export const NOTHING = "∅";

/** The whitespace at the ends of a replacement, which is the invisible part. */
const EDGES = /^\s+|\s+$/g;

export interface Choice {
  /** What the correction writes, exactly as the server sent it. */
  value: string;
  /** What the line shows, never blank. */
  text: string;
  /** A deletion, shown as the text it takes away. */
  struck: boolean;
}

/**
 * How one replacement is shown, and what it writes. A deletion and a replacement of whitespace
 * would be lines with nothing to read, so what they do is shown instead: the text taken away, or a
 * mark per space, in no language since the mistake may be in any. Null for anything that is no
 * string, which the callers skip.
 */
export function choiceFor(value: unknown, covered: unknown): Choice | null {
  if (typeof value !== "string") return null;
  if (value === "") {
    // Whitespace struck through is still nothing to look at.
    const seen = typeof covered === "string" && covered.trim() !== "";
    return { value, text: seen ? covered : NOTHING, struck: true };
  }
  // Only the ends, so a replacement of several words keeps the spaces between them.
  const text = value.replace(EDGES, (run) => SPACE.repeat(run.length));
  return { value, text, struck: false };
}

export interface Offer {
  /** The message shortened to MESSAGE_LIMIT with ELLIPSIS from mistakes.ts, null without a usable one. */
  explanation: string | null;
  /** At most MAX_REPLACEMENTS kept choices, in the server's order. A refused value costs no place. */
  choices: Choice[];
}

/** The server's message whole, null unless it is a string with something visible in it. */
export function messageOf(message: unknown): string | null {
  // An explanation of nothing visible would be a line that takes a click and says nothing.
  return typeof message === "string" && message.trim() !== "" ? message : null;
}

/** What the view and the menu of corrections offer for one mistake. */
export function offerOf(mistake: {
  message: unknown;
  replacements: unknown;
  text: unknown;
}): Offer {
  const replacements = mistake?.replacements;
  const covered = mistake?.text;

  const choices: Choice[] = [];
  for (const value of Array.isArray(replacements) ? replacements : []) {
    if (choices.length >= MAX_REPLACEMENTS) break;
    const choice = choiceFor(value, covered);
    if (choice !== null) choices.push(choice);
  }

  const whole = messageOf(mistake?.message);
  return { explanation: whole === null ? null : shortened(whole), choices };
}

/** The server's category name when usable (trimmed), the family's word from `words` otherwise. */
export function labelOf(
  categoryName: unknown,
  family: Family,
  words: Readonly<Record<Family, string>>,
): string {
  // The name is in the language of the text and finer than the five families, so it wins whenever
  // the server gave one.
  const named = typeof categoryName === "string" ? categoryName.trim() : "";
  return named === "" ? words[family] : named;
}

// Counted in characters as a reader counts them, so the cut never leaves half of an emoji, which is
// no character and draws as a replacement glyph. The ellipsis is counted in the limit.
function shortened(message: string): string {
  const characters = [...message];
  if (characters.length <= MESSAGE_LIMIT) return message;
  return characters.slice(0, MESSAGE_LIMIT - 1).join("") + ELLIPSIS;
}
