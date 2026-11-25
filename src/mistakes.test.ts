// SPDX-License-Identifier: LGPL-3.0-or-later
// Copyright (C) 2026 Adrien Kara

import { describe, expect, it } from "vitest";
import { untyped } from "../test/helpers.js";
import {
  CONTEXT,
  ELLIPSIS,
  type Extract,
  extractOf,
  placeAfter,
  placeKept,
} from "./mistakes.js";

// The extract is the line the mistake sits on, cut around it, because the view is read away from
// the text and a word alone says nothing about where it is. What the cutting took away is marked,
// and only where the cutting ended the extract, so the reader is never sent looking for words the
// text does not hold. The count is of what a correction would touch. A correction leaves the reader
// at the place they were, a list rebuilt on its own leaves them on the mistake they were reading,
// and nothing here throws: a mistake that describes nothing costs its own row, never the view.

// Written here and not captured, because nothing in it comes from the server. The middle line is
// longer than twice the context on purpose, so a mistake in it is cut by the context and not by
// the line.
const BODY = [
  "Hier je suis aller a la mer.",
  "Nous avons mangé des glaces et nous avons nagé toute la journée durant sans jamais nous plaindre.",
  "Merci merci et bientot",
].join("\n");

/** The same text with Windows line ends, as a document saved on Windows holds it. */
const CRLF_BODY = BODY.replaceAll("\n", "\r\n");

// The span one word of the body occupies, so no offset in this file is counted by hand. `needle`
// appears once, and `word` is the part of it the mistake covers.
function spanOf(
  needle: string,
  word = needle,
): { offset: number; length: number } {
  const at = BODY.indexOf(needle);
  return { offset: at + needle.indexOf(word), length: word.length };
}

// A mistake as the view holds one. Everything but the span is there although the extract has no
// use for it, because a function reading more than it needs is what this suite is here to catch.
function mistakeOn(needle: string, word = needle, replacements = ["corrigé"]) {
  return {
    ...spanOf(needle, word),
    text: word,
    message: "Cette phrase demande un participe passé.",
    replacements,
    ruleId: "PARTICIPE_PASSE",
    categoryId: "GRAMMAR",
    categoryName: "Grammaire",
    issueType: "grammar",
  };
}

// Literal and never derived, because an expectation computed the way the module computes it would
// prove nothing about either.
const EVERY_EXTRACT: [string, ReturnType<typeof mistakeOn>, Extract][] = [
  [
    "at the very start of the text",
    mistakeOn("Hier"),
    {
      before: "",
      covered: "Hier",
      after: " je suis aller a la mer.",
      characters: 4,
      opening: "",
      closing: "",
    },
  ],
  [
    "at the very end of the text",
    mistakeOn("bientot"),
    {
      before: "Merci merci et ",
      covered: "bientot",
      after: "",
      characters: 7,
      opening: "",
      closing: "",
    },
  ],
  [
    "covering a single character",
    mistakeOn(" a ", "a"),
    {
      before: "Hier je suis aller ",
      covered: "a",
      after: " la mer.",
      characters: 1,
      opening: "",
      closing: "",
    },
  ],
  [
    "spanning several words",
    mistakeOn("aller a la"),
    {
      before: "Hier je suis ",
      covered: "aller a la",
      after: " mer.",
      characters: 10,
      opening: "",
      closing: "",
    },
  ],
  [
    "whose replacement is a deletion",
    mistakeOn("merci ", "merci ", [""]),
    {
      before: "Merci ",
      covered: "merci ",
      after: "et bientot",
      characters: 6,
      opening: "",
      closing: "",
    },
  ],
  [
    "with more than the context on either side",
    mistakeOn("toute"),
    {
      before: "des glaces et nous avons nagé ",
      covered: "toute",
      after: " la journée durant sans jamais",
      characters: 5,
      opening: ELLIPSIS,
      closing: ELLIPSIS,
    },
  ],
  [
    "at the start of a line that is not the start of the text",
    mistakeOn("Nous"),
    {
      before: "",
      covered: "Nous",
      after: " avons mangé des glaces et nou",
      characters: 4,
      opening: "",
      closing: ELLIPSIS,
    },
  ],
  [
    "at the end of a line that is not the end of the text",
    mistakeOn("plaindre."),
    {
      before: "urnée durant sans jamais nous ",
      covered: "plaindre.",
      after: "",
      characters: 9,
      opening: ELLIPSIS,
      closing: "",
    },
  ],
];

// The view reads mistakes from a pass that may be older than the text, so a span pointing outside
// it is the ordinary case of a text that has moved on, never a reason to throw.
const EVERY_EMPTY: [string, unknown, unknown][] = [
  ["a mistake that is null", BODY, null],
  ["a mistake that is undefined", BODY, undefined],
  ["a mistake that is a number", BODY, 7],
  ["a mistake that is a string", BODY, "aller"],
  ["a mistake that is an array", BODY, [{ offset: 0, length: 4 }]],
  ["an offset that is missing", BODY, { length: 4 }],
  ["a length that is missing", BODY, { offset: 0 }],
  ["an offset that is negative", BODY, { offset: -1, length: 4 }],
  ["a length that is negative", BODY, { offset: 4, length: -2 }],
  ["an offset that is not whole", BODY, { offset: 1.5, length: 4 }],
  ["a length that is not whole", BODY, { offset: 0, length: 2.5 }],
  ["an offset that is no number", BODY, { offset: "0", length: 4 }],
  ["a length that is no number", BODY, { offset: 0, length: "4" }],
  [
    "an offset past the end of the text",
    BODY,
    { offset: BODY.length + 1, length: 1 },
  ],
  [
    "a span reaching past the end of the text",
    BODY,
    { offset: BODY.length - 2, length: 5 },
  ],
  ["a text that is empty", "", { offset: 0, length: 1 }],
  ["a text that is null", null, { offset: 0, length: 4 }],
  ["a text that is undefined", undefined, { offset: 0, length: 4 }],
  ["a text that is a number", 42, { offset: 0, length: 4 }],
  ["a text that is an array", ["Hier"], { offset: 0, length: 4 }],
];

const NOTHING: Extract = {
  before: "",
  covered: "",
  after: "",
  characters: 0,
  opening: "",
  closing: "",
};

describe("extractOf", () => {
  it.each(EVERY_EXTRACT)(
    "cuts the extract of a mistake %s",
    (_label, mistake, expected) => {
      expect(extractOf(BODY, mistake)).toEqual(expected);
    },
  );

  it.each(EVERY_EXTRACT)(
    "cuts the extract of a mistake %s from the text itself",
    (_label, mistake) => {
      // Never rebuilt from the covered text: the three pieces read in a row are what the writer will
      // find in the file, where the correction will land. The marks travel apart for the same reason.
      const { before, covered, after } = extractOf(BODY, mistake);
      const at = BODY.indexOf(before + covered + after);

      expect(at, `${before}${covered}${after}`).not.toBe(-1);
      expect(at + before.length).toBe(mistake.offset);
    },
  );

  it.each(EVERY_EMPTY)(
    "shows nothing for a mistake describing nothing (%s)",
    (_label, text, mistake) => {
      expect(extractOf(untyped(text), untyped(mistake))).toEqual(NOTHING);
    },
  );

  it("keeps either side within the context", () => {
    // The row is read at a glance, so the context makes the mistake recognisable and never repeats
    // the line.
    for (let offset = 0; offset < BODY.length; offset += 1) {
      const { before, after } = extractOf(BODY, { offset, length: 1 });

      expect(before.length, `${offset} before`).toBeLessThanOrEqual(CONTEXT);
      expect(after.length, `${offset} after`).toBeLessThanOrEqual(CONTEXT);
    }
  });

  it("never crosses a line end", () => {
    // A row shows one line, and a context that ran over a line end would show the end of one
    // against the start of the next, as a sentence the writer never wrote.
    for (let offset = 0; offset < BODY.length; offset += 1) {
      const { before, covered, after } = extractOf(BODY, { offset, length: 1 });

      expect(before, `${offset} before`).not.toContain("\n");
      expect(after, `${offset} after`).not.toContain("\n");
      expect(covered).toBe(BODY.slice(offset, offset + 1));
    }
  });

  it("carries no part of a Windows line end", () => {
    // A document saved on Windows ends its lines with CR LF, and a stray CR in a row is a character
    // the reader cannot see and the label may not draw.
    for (let offset = 0; offset < CRLF_BODY.length; offset += 1) {
      const { before, after } = extractOf(CRLF_BODY, { offset, length: 1 });

      expect(before, `${offset} before`).not.toMatch(/[\r\n]/);
      expect(after, `${offset} after`).not.toMatch(/[\r\n]/);
    }
  });

  it("cuts the same extracts out of a Windows document", () => {
    const shift = (mistake: ReturnType<typeof mistakeOn>) => {
      const lineBreaks = BODY.slice(0, mistake.offset).split("\n").length - 1;
      return { ...mistake, offset: mistake.offset + lineBreaks };
    };

    for (const [label, mistake, expected] of EVERY_EXTRACT) {
      expect(extractOf(CRLF_BODY, shift(mistake)), label).toEqual(expected);
    }
  });

  it("marks a cut where the context cut the text, and nowhere else", () => {
    // A line that ended before the context did left nothing out, and a side that was cut always
    // shows the whole context, so that is what says one was.
    for (let offset = 0; offset < BODY.length; offset += 1) {
      const { before, after, opening, closing } = extractOf(BODY, {
        offset,
        length: 1,
      });

      expect(["", ELLIPSIS]).toContain(opening);
      expect(["", ELLIPSIS]).toContain(closing);
      if (opening === ELLIPSIS)
        expect(before.length, `${offset} before`).toBe(CONTEXT);
      if (closing === ELLIPSIS)
        expect(after.length, `${offset} after`).toBe(CONTEXT);
    }
  });

  it("marks a cut with one character, so a cut costs the row almost no room", () => {
    expect([...ELLIPSIS]).toHaveLength(1);
  });

  it("counts the covered span, whatever the replacement writes", () => {
    // A deletion writes nothing and still takes those characters away, so a count read from the
    // replacement would say a deletion touches nothing at all.
    const span = spanOf("merci ");

    for (const replacements of [[""], ["merci"], ["merci beaucoup "], []]) {
      const mistake = { ...span, replacements };

      const { characters } = extractOf(BODY, mistake);

      expect(characters, JSON.stringify(replacements)).toBe(span.length);
    }
  });

  it("counts characters as a reader counts them, not in the units an offset is in", () => {
    // An offset is in UTF-16 code units, where an emoji is two, and a row saying a correction
    // touches two characters where one is on screen states a number nobody can check.
    const body = "Bravo 👍👍 a tous";
    const thumbs = body.indexOf("👍");

    expect(extractOf(body, { offset: thumbs, length: 4 })).toEqual({
      before: "Bravo ",
      covered: "👍👍",
      after: " a tous",
      characters: 2,
      opening: "",
      closing: "",
    });
  });

  it("leaves the mistake it was given alone", () => {
    // The view keeps that mistake to write the correction with, so an extract that edited it would
    // apply something else than what the server reported.
    const mistake = mistakeOn("aller a la");
    const before = structuredClone(mistake);

    extractOf(BODY, mistake);

    expect(mistake).toEqual(before);
  });
});

describe("placeAfter", () => {
  it.each([
    ["resolving the first of seven", 0, 6, 0],
    ["resolving the third of seven", 2, 6, 2],
    ["resolving the last of seven", 6, 6, 5],
    ["resolving the only one there was", 0, 0, null],
    ["a list that came back empty", 3, 0, null],
    ["a list that came back shorter than the place", 5, 3, 2],
    ["a list that came back longer than it was", 2, 9, 2],
  ])("gives the place left by %s", (_label, resolved, remaining, expected) => {
    expect(placeAfter(resolved, remaining)).toBe(expected);
  });

  it.each([
    ["a list holding nothing", 3, 0],
    ["a count that is negative", 3, -1],
    ["a count that is not whole", 3, 2.5],
    ["a count that is no number", 3, "4"],
    ["a count that is missing", 3, undefined],
    ["a count that is null", 3, null],
  ])("gives nowhere to stand in %s", (_label, resolved, remaining) => {
    expect(placeAfter(resolved, untyped(remaining))).toBeNull();
  });

  it.each([
    ["a place that is negative", -1, 5],
    ["a place that is not whole", 1.5, 5],
    ["a place that is no number", "2", 5],
    ["a place that is missing", undefined, 5],
    ["a place that is null", null, 5],
  ])("answers the first row for %s", (_label, resolved, remaining) => {
    expect(placeAfter(untyped(resolved), remaining)).toBe(0);
  });

  it("keeps a step off either end of the list on the list", () => {
    // A step of the arrow keys asks the same question as a correction: a place, bounded by what
    // the list holds.
    expect(placeAfter(-1, 4)).toBe(0);
    expect(placeAfter(4, 4)).toBe(3);
  });

  it("never sends the reader backwards past the next mistake", () => {
    // Everything after the resolved one has moved up by exactly one, so the place it held is where
    // the next one now is. Anything smaller would offer a mistake already passed, anything larger
    // would skip one.
    const seven = 7;

    for (let resolved = 0; resolved < seven; resolved += 1) {
      expect(placeAfter(resolved, seven - 1), `resolved ${resolved}`).toBe(
        Math.min(resolved, seven - 2),
      );
    }
  });
});

describe("placeKept", () => {
  // Four different spans, so each one is its own mistake under the only comparison that carries
  // across a change of the text: the rule and the text covered.
  const READING = [
    mistakeOn("aller a la", "aller"),
    mistakeOn(" a ", "a"),
    mistakeOn("merci ", "merci "),
    mistakeOn("bientot"),
  ];
  const APPEARED = mistakeOn("Hier");
  const WITHOUT_THE_THIRD = [READING[0], READING[1], READING[3]];

  // Spelled out and never computed, because an expectation worked out the way the module works it
  // out would prove nothing about either.
  it.each([
    ["a list that did not change", READING, 2, READING, 2],
    [
      "a mistake fixed by hand before the one being read",
      READING,
      2,
      [READING[0], ...READING.slice(2)],
      1,
    ],
    [
      "a mistake fixed by hand after the one being read",
      READING,
      1,
      WITHOUT_THE_THIRD,
      1,
    ],
    [
      "a mistake made by hand before the one being read",
      READING,
      2,
      [APPEARED, ...READING],
      3,
    ],
    [
      "a mistake made by hand after the one being read",
      READING,
      1,
      [...READING, APPEARED],
      1,
    ],
    ["the mistake being read fixed by hand", READING, 2, WITHOUT_THE_THIRD, 2],
    [
      "the last mistake being read fixed by hand",
      READING,
      3,
      [READING[0], READING[1], READING[2]],
      2,
    ],
    [
      "a list that shrank past the place and left the mistake behind",
      READING,
      3,
      [READING[0]],
      0,
    ],
    ["a list that arrived empty", READING, 2, [], null],
  ])("keeps the place across %s", (_label, reading, was, arrived, expected) => {
    expect(placeKept(reading[was], arrived, was)).toBe(expected);
  });

  it("gives the first row to a reader who was standing nowhere", () => {
    expect(placeKept(null, READING, null)).toBe(0);
  });

  // A standing mistake that describes nothing is the ordinary case of a view that has just opened,
  // and the place then falls back on the number.
  it.each([
    ["a mistake that is null", null, READING, 2, 2],
    ["a mistake that is undefined", undefined, READING, 2, 2],
    ["a mistake that is a number", 7, READING, 2, 2],
    ["a mistake that is a string", "aller", READING, 2, 2],
    [
      "a mistake carrying no text",
      { ruleId: "PARTICIPE_PASSE" },
      READING,
      2,
      2,
    ],
    ["a mistake whose text is no text", { text: 42 }, READING, 2, 2],
    ["a list that is no array", READING[2], "aller", 2, null],
    ["a list that is null", READING[2], null, 2, null],
    ["a list that is undefined", READING[2], undefined, 2, null],
  ])(
    "falls back on the number for %s",
    (_label, standing, arrived, was, expected) => {
      expect(placeKept(untyped(standing), untyped(arrived), was)).toBe(
        expected,
      );
    },
  );

  it("leaves the reader on the very mistake they were on when the list came back the same", () => {
    // The list comes back after every pass, most of them changing nothing at all, and a reader
    // moved by one of those would be moved for nothing.
    for (const [was, mistake] of READING.entries()) {
      expect(placeKept(mistake, READING, was), `${was}: ${mistake.text}`).toBe(
        was,
      );
    }
  });

  it("finds a mistake again where it moved to, and not where its number was", () => {
    // Every number after a mistake fixed by hand has moved by one, and a reader held at theirs
    // would be aiming at the mistake that took its place.
    const arrived = [READING[1], READING[2], READING[3]];

    expect(placeKept(READING[3], arrived, 3)).toBe(2);
    expect(placeKept(READING[2], arrived, 2)).toBe(1);
  });

  it("keeps the reader on the nearer of a word flagged twice by one rule", () => {
    // Nothing tells the two rows apart. The nearer one is where the reader was aiming, and a tie goes
    // to the earlier, the list being read from the top.
    const twice = [READING[2], READING[0], READING[2]];

    expect(placeKept(READING[2], twice, 2)).toBe(2);
    expect(placeKept(READING[2], twice, 0)).toBe(0);
    expect(placeKept(READING[2], twice, 1)).toBe(0);
  });

  it("takes a mistake whose rule differs for another mistake, whatever text it covers", () => {
    // The same word flagged by another rule is another row, with another explanation and other
    // replacements behind it.
    const renamed = { ...READING[2], ruleId: "FRENCH_WHITESPACE" };

    expect(placeKept(READING[2], [READING[0], renamed], 2)).toBe(1);
    expect(placeKept(READING[2], [READING[0], renamed, READING[2]], 2)).toBe(2);
  });

  it("leaves the list and the mistake it was given alone", () => {
    // The view keeps both to draw the rows and to write the corrections with.
    const arrived = [...READING];
    const before = structuredClone({ standing: READING[2], arrived });

    placeKept(READING[2], arrived, 2);

    expect({ standing: READING[2], arrived }).toEqual(before);
  });
});
