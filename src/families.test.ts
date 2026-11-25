// SPDX-License-Identifier: LGPL-3.0-or-later
// Copyright (C) 2026 Adrien Kara

import { describe, expect, it } from "vitest";
import { untyped } from "../test/helpers.js";
import { FAMILIES, familyOf } from "./families.js";

// The family is read from issueType, the server's own word for the kind of mistake, because it is
// spelled the same whatever the language while a category id is named after the rule set that
// produced it. A kind nobody recognises still gets a family, so every mark has a colour.

// Every issue type worth naming, and the family it belongs to. The values are the server's, from
// the captures and from the localisation quality vocabulary LanguageTool draws them from. Five
// colours is what can be told apart at a glance, so most of the vocabulary lands in other.
const KNOWN: [string, string][] = [
  ["misspelling", "misspelling"],
  ["grammar", "grammar"],
  ["typographical", "typographical"],
  ["whitespace", "typographical"],
  ["formatting", "typographical"],
  ["style", "style"],
  ["register", "style"],
  ["locale-violation", "style"],
  ["other", "other"],
  ["uncategorized", "other"],
  ["duplication", "other"],
  ["inconsistency", "other"],
  ["characters", "other"],
  ["terminology", "other"],
  ["non-conformance", "other"],
];

const NOT_A_STRING: [string, unknown][] = [
  ["nothing at all", undefined],
  ["null", null],
  ["zero", 0],
  ["a number", 42],
  ["NaN", Number.NaN],
  ["true", true],
  ["false", false],
  ["an object", {}],
  ["an empty array", []],
  ["an array holding an issue type", ["misspelling"]],
  ["a match instead of its field", { issueType: "misspelling" }],
  ["a String object", Object("misspelling")],
];

describe("FAMILIES", () => {
  it("ends on other, the family of every kind nobody named", () => {
    expect(FAMILIES.at(-1)).toBe("other");
  });
});

describe("familyOf", () => {
  it.each(KNOWN)("puts %s in the %s family", (issueType, family) => {
    expect(familyOf(issueType)).toBe(family);
  });

  it("puts an issue type nobody has a family for in other", () => {
    // The vocabulary is longer than five words and grows with the rule sets, so the default is the
    // ordinary case, not the exception.
    expect(familyOf("what-the-server-invents-next")).toBe("other");
    expect(familyOf("mistranslation")).toBe("other");
  });

  it("puts an empty issue type in other", () => {
    // What the server client normalises a missing rule.issueType to.
    expect(familyOf("")).toBe("other");
  });

  it.each([
    ["spaces alone", "   "],
    ["a tab", "\t"],
    ["a newline", "\n"],
  ])("puts an issue type made of %s in other", (_label, value) => {
    expect(familyOf(value)).toBe("other");
  });

  it.each([
    ["upper case", "MISSPELLING", "misspelling"],
    ["mixed case", "MisSpelling", "misspelling"],
    ["a capital on a folded type", "Whitespace", "typographical"],
    ["upper case on a hyphenated type", "LOCALE-VIOLATION", "style"],
    ["leading and trailing spaces", "  misspelling  ", "misspelling"],
    ["a tab and a newline around it", "\tgrammar\n", "grammar"],
    ["both at once", "  Locale-Violation  ", "style"],
  ])("still reads an issue type spelled with %s", (_label, value, family) => {
    // LanguageTool's own rule sets are not consistent about the spelling.
    expect(familyOf(value)).toBe(family);
  });

  it("does not put an issue type that merely contains a family name in that family", () => {
    // locale-specific-content is a real value and it is not locale-violation. Matching on a prefix
    // or a substring would put it in the style family.
    expect(familyOf("locale-specific-content")).toBe("other");
    expect(familyOf("style-guide")).toBe("other");
    expect(familyOf("misspellings")).toBe("other");
    expect(familyOf("a grammar problem")).toBe("other");
  });

  it.each([
    "constructor",
    "toString",
    "__proto__",
    "hasOwnProperty",
    "valueOf",
  ])("puts %s in other rather than reading an inherited key", (issueType) => {
    expect(familyOf(issueType)).toBe("other");
  });

  it.each(NOT_A_STRING)(
    "puts an issue type that is no string (%s) in other",
    (_label, value) => {
      expect(familyOf(untyped(value))).toBe("other");
    },
  );

  it("always answers one of the families", () => {
    for (const value of [
      ...KNOWN.map(([issueType]) => issueType),
      "",
      "  ",
      null,
      42,
      {},
    ]) {
      expect(FAMILIES, `familyOf(${String(value)})`).toContain(
        familyOf(untyped(value)),
      );
    }
  });
});
