// SPDX-License-Identifier: LGPL-3.0-or-later
// Copyright (C) 2026 Adrien Kara

// The families of mistake: LanguageTool's issue types folded down to five colours, which is what
// can be told apart at a glance. The colours themselves are not chosen here: each add-on gives
// every family a colour of its own.

export const FAMILIES = [
  "misspelling",
  "grammar",
  "typographical",
  "style",
  "other",
] as const;

export type Family = (typeof FAMILIES)[number];

// A Map rather than an object, because an unknown issue type must read as nothing, and a plain
// object answers constructor or toString with something inherited.
const FAMILY_OF = new Map<string, Family>([
  ["misspelling", "misspelling"],
  ["grammar", "grammar"],
  ["typographical", "typographical"],
  ["whitespace", "typographical"],
  ["formatting", "typographical"],
  ["style", "style"],
  ["register", "style"],
  ["locale-violation", "style"],
]);

/**
 * The family of one issue type, as the server client reports it. Anything the server did not name
 * is other: the vocabulary is the server's, and it grows with its rules.
 */
export function familyOf(issueType: string): Family {
  const kind =
    typeof issueType === "string" ? issueType.trim().toLowerCase() : "";
  return FAMILY_OF.get(kind) ?? "other";
}
