// SPDX-License-Identifier: LGPL-3.0-or-later
// Copyright (C) 2026 Adrien Kara

// What a click on a correction carries, in the shape every add-on shares, and the check of that
// shape. Which document it is for, and which version of it, is the add-on's own addressing, carried
// beside it.

/** Plain JSON, since it travels as the argument of a command or in a message. */
export interface Correction {
  offset: number;
  length: number;
  /** The text the mistake covered, which must still be there for anything to be written. */
  expected: string;
  value: string;
}

/**
 * Whether a value has the shape of a correction, whatever fields of its own an add-on carries
 * besides. Whether it still fits the text is for the add-on's addressing and stillCovers to say,
 * against the document as it stands. A negative span is refused here, since no text can ever be
 * found under it and its button would only fail.
 */
export function isCorrection(value: unknown): value is Correction {
  if (typeof value !== "object" || value === null) return false;
  const {
    offset,
    length,
    expected,
    value: written,
  } = value as Record<string, unknown>;
  return (
    isCount(offset) &&
    isCount(length) &&
    typeof expected === "string" &&
    typeof written === "string"
  );
}

/** An offset, a length or a row of the view: a whole number, zero included, and nothing else. */
export function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}
