// SPDX-License-Identifier: LGPL-3.0-or-later
// Copyright (C) 2026 Adrien Kara

import { describe, expect, it } from "vitest";
import { untyped } from "../test/helpers.js";
import {
  afterReplacement,
  type Block,
  blockAt,
  blocksOf,
  chunkBlocks,
  matchAt,
  matchesForBlocks,
  missingBlocks,
  prune,
  readingOf,
  SEPARATOR,
  splitMatches,
} from "./blocks.js";
import type { Slice } from "./prose.js";

// The text is cut into paragraphs, each remembered under its own text with the matches the server
// gave for it, so an edited paragraph is a miss and an untouched one a hit. Everything here turns
// on one property: where a match lands in the document once it comes back from a paragraph sent
// alone, or from a chunk of several. An offset off by one marks the wrong word, so the boundaries
// are asserted, not assumed.

interface TestMatch {
  offset: number;
  length: number;
  message: string;
  replacements: string[];
  ruleId: string;
  categoryId: string;
}

/** A match as the server client normalises one, its offset relative to what was sent. */
function match(
  offset: number,
  length: number,
  message = "Possible typo",
): TestMatch {
  return {
    offset,
    length,
    message,
    replacements: ["fixed"],
    ruleId: "MORFOLOGIK_RULE",
    categoryId: "TYPOS",
  };
}

/** A paragraph that is prose from end to end, starting at `start` in the document. */
function block(text: string, start = 0): Block {
  return { text, parts: [{ text, start }] };
}

/** A slice of a chunk: the same shape as a part of a block, its start counted in the chunk. */
function part(text: string, start = 0): Slice {
  return { text, start };
}

/** The text a match covers in the document, which is what a reader sees marked. */
function covered(
  document: string,
  found: { offset: number; length: number },
): string {
  return document.slice(found.offset, found.offset + found.length);
}

/** Offsets no position can ever resolve to. */
const NOT_NUMBERS: [string, unknown][] = [
  ["undefined", undefined],
  ["null", null],
  ["NaN", Number.NaN],
  ["Infinity", Number.POSITIVE_INFINITY],
  ["minus Infinity", Number.NEGATIVE_INFINITY],
  ["a numeric string", "5"],
  ["an empty string", ""],
  ["a word", "five"],
  ["true", true],
  ["false", false],
  ["an object", {}],
  ["an empty array", []],
  ["an array holding a number", [5]],
];

describe("blocksOf", () => {
  it("gives a paragraph of prose as a block of one part", () => {
    expect(blocksOf("Hello world.\n\nI recieve it.\n", "markdown")).toEqual([
      { text: "Hello world.", parts: [{ text: "Hello world.", start: 0 }] },
      { text: "I recieve it.", parts: [{ text: "I recieve it.", start: 14 }] },
    ]);
  });

  it("joins the parts of a paragraph by the separator, where the code was", () => {
    const [found] = blocksOf("Call `getUser()` before the loop.", "markdown");

    expect(found).toEqual({
      text: "Call \n before the loop.",
      parts: [
        { text: "Call ", start: 0 },
        { text: " before the loop.", start: 16 },
      ],
    });
  });

  it("puts a line break where the code was, never two spaces glued together", () => {
    // The server reads a line break inside a paragraph as a space, and two spaces as a typo of the
    // user's.
    expect(SEPARATOR).toBe("\n");
    expect(
      blocksOf("Call `getUser()` before the loop.", "markdown")[0].text,
    ).not.toContain("  ");
  });

  it("cuts according to the syntax it is given", () => {
    const text = "Call `getUser()` now.";

    expect(blocksOf(text, "markdown").map((found) => found.text)).toEqual([
      "Call \n now.",
    ]);
    expect(blocksOf(text, "plaintext").map((found) => found.text)).toEqual([
      text,
    ]);
  });

  it("gives nothing for a document without prose", () => {
    expect(blocksOf("", "markdown")).toEqual([]);
    expect(blocksOf("```\ncode\n```\n", "markdown")).toEqual([]);
  });
});

// The reading an add-on gives for a text written in a syntax the library knows: the text untouched,
// and its prose found as blocksOf finds it.
describe("readingOf", () => {
  const text = "Call `getUser()` now.\n\n```\ncode\n```\n\nI recieve it.\n";

  it.each(["markdown", "mdx", "plaintext"] as const)(
    "gives the text as it is and the blocks of its %s",
    (syntax) => {
      const reading = readingOf(text, syntax);

      expect(reading.text).toBe(text);
      expect(reading.blocks).toEqual(blocksOf(text, syntax));
    },
  );

  it("cuts according to the syntax it is given", () => {
    expect(
      readingOf(text, "markdown").blocks.map((found) => found.text),
    ).toEqual(["Call \n now.", "I recieve it."]);
    expect(
      readingOf(text, "plaintext").blocks.map((found) => found.text),
    ).toEqual(["Call `getUser()` now.", "```\ncode\n```", "I recieve it."]);
  });

  it("gives an empty text no block", () => {
    expect(readingOf("", "markdown")).toEqual({ text: "", blocks: [] });
  });
});

// While the language is not known, the whole text goes out at once, cut into chunks the server
// accepts, and one answer is filed back paragraph by paragraph. The server detects the language
// from what it is given and gets it wrong on a lone short paragraph, and it refuses a text past a
// size, so the whole text cannot leave in one piece either.
describe("chunkBlocks", () => {
  const SHAPES: [string, string[]][] = [
    ["a single paragraph", ["Hello world."]],
    ["three short paragraphs", ["One.", "Two.", "Three."]],
    [
      "accents and emoji",
      ["Une phrase accentuée : déjà vu.", "Deux \u{1f600} emoji \u{1f600}."],
    ],
    ["a paragraph padded with spaces", ["  Indented line.  ", "Next."]],
    ["a paragraph cut around code", ["Call \n before the loop.", "Next."]],
    [
      "a long paragraph among short ones",
      ["Short.", "long ".repeat(20), "Short again."],
    ],
  ];
  const LIMITS = [0, 1, 4, 5, 6, 7, 16, 20, 74, 200];

  type Assertion = (
    chunks: ReturnType<typeof chunkBlocks>,
    texts: string[],
    limit: number,
  ) => void;

  function forEveryShape(assertion: Assertion): void {
    for (const [, texts] of SHAPES) {
      for (const limit of LIMITS)
        assertion(chunkBlocks(texts, limit), texts, limit);
    }
  }

  it("gives a single text one chunk that is exactly that text", () => {
    expect(chunkBlocks(["Only one."], 100)).toEqual([
      { text: "Only one.", parts: [part("Only one.", 0)] },
    ]);
  });

  it("keeps everything in one chunk when it all fits", () => {
    expect(chunkBlocks(["One.", "Two.", "Three."], 100)).toEqual([
      {
        text: "One.\nTwo.\nThree.",
        parts: [part("One.", 0), part("Two.", 5), part("Three.", 10)],
      },
    ]);
  });

  it("opens a second chunk when the next text would cross the limit", () => {
    // A part's start is counted from its chunk: the third text starts at 0 in the request that
    // carries it.
    expect(chunkBlocks(["One.", "Two.", "Three."], 15)).toEqual([
      { text: "One.\nTwo.", parts: [part("One.", 0), part("Two.", 5)] },
      { text: "Three.", parts: [part("Three.", 0)] },
    ]);
  });

  it("moves the last text out for one character less", () => {
    // "One.\nTwo.\nThree." is 16 characters, separators included.
    const fitting = chunkBlocks(["One.", "Two.", "Three."], 16);

    expect(fitting).toHaveLength(1);
    expect(fitting[0].text).toHaveLength(16);
    expect(chunkBlocks(["One.", "Two.", "Three."], 15)).toHaveLength(2);
  });

  it("counts the joining separators towards the limit", () => {
    // They are part of what the server is sent, so they are part of what it may refuse.
    expect(chunkBlocks(["aaa", "bbb", "ccc"], 10)).toEqual([
      { text: "aaa\nbbb", parts: [part("aaa", 0), part("bbb", 4)] },
      { text: "ccc", parts: [part("ccc", 0)] },
    ]);
    expect(chunkBlocks(["aaa", "bbb", "ccc"], 11)).toHaveLength(1);
  });

  it("fills a chunk with a text exactly at the limit", () => {
    const exact = "x".repeat(10);

    expect(chunkBlocks([exact, "y"], 10)).toEqual([
      { text: exact, parts: [part(exact, 0)] },
      { text: "y", parts: [part("y", 0)] },
    ]);
  });

  it("gives a text longer than the limit an oversized chunk of its own", () => {
    // Dropping the paragraph would lose what the user wrote without telling them, which is worse
    // than a request the server answers with its limit.
    const huge = "z".repeat(25);
    const chunks = chunkBlocks(["Before.", huge, "After."], 10);

    expect(chunks).toEqual([
      { text: "Before.", parts: [part("Before.", 0)] },
      { text: huge, parts: [part(huge, 0)] },
      { text: "After.", parts: [part("After.", 0)] },
    ]);
  });

  it("gives nothing for no text", () => {
    expect(chunkBlocks([], 100)).toEqual([]);
    expect(chunkBlocks([], 0)).toEqual([]);
  });

  it("gives one chunk per text for a limit of zero, and loses none", () => {
    expect(chunkBlocks(["One.", "Two."], 0)).toEqual([
      { text: "One.", parts: [part("One.", 0)] },
      { text: "Two.", parts: [part("Two.", 0)] },
    ]);
  });

  it("slices every part back out of the chunk that holds it", () => {
    forEveryShape((chunks) => {
      for (const chunk of chunks) {
        for (const found of chunk.parts) {
          expect(
            chunk.text.slice(found.start, found.start + found.text.length),
          ).toBe(found.text);
        }
      }
    });
  });

  it("makes a chunk of its parts joined by the separator, nothing more", () => {
    forEveryShape((chunks) => {
      for (const chunk of chunks) {
        expect(chunk.text).toBe(
          chunk.parts.map((found) => found.text).join(SEPARATOR),
        );
      }
    });
  });

  it("gives back the texts it was given, in order, none lost and none invented", () => {
    forEveryShape((chunks, texts) => {
      expect(
        chunks.flatMap((chunk) => chunk.parts.map((found) => found.text)),
      ).toEqual(texts);
    });
  });

  it("crosses the limit only with a text that alone already does", () => {
    forEveryShape((chunks, _texts, limit) => {
      for (const chunk of chunks.filter((found) => found.text.length > limit)) {
        expect(chunk.parts).toHaveLength(1);
        expect(chunk.parts[0].text.length).toBeGreaterThan(limit);
      }
    });
  });

  it("leaves a chunk no room for the first text of the next one", () => {
    // A chunk closed early is a request that could have been spared, and a shorter text for the
    // detection to read.
    forEveryShape((chunks, _texts, limit) => {
      for (let index = 0; index + 1 < chunks.length; index += 1) {
        const joined =
          chunks[index].text.length +
          SEPARATOR.length +
          chunks[index + 1].parts[0].text.length;
        expect(joined).toBeGreaterThan(limit);
      }
    });
  });

  it("gives a chunk only the contract fields", () => {
    const [chunk] = chunkBlocks(["One.", "Two."], 100);

    expect(Object.keys(chunk).sort()).toEqual(["parts", "text"]);
    expect(Object.keys(chunk.parts[0]).sort()).toEqual(["start", "text"]);
  });
});

describe("splitMatches", () => {
  it("keeps the offset of a match in the first part", () => {
    const parts = [part("Hello wrold.", 0), part("Second one.", 13)];

    expect(splitMatches([match(6, 5)], parts)).toEqual([
      { text: "Hello wrold.", matches: [match(6, 5)] },
      { text: "Second one.", matches: [] },
    ]);
  });

  it("makes a match in a later part relative to that part", () => {
    // 15 in the chunk that was sent, 2 in the paragraph the cache files it under.
    const parts = [part("Hello world.", 0), part("I recieve the file.", 13)];

    expect(splitMatches([match(15, 7)], parts)).toEqual([
      { text: "Hello world.", matches: [] },
      { text: "I recieve the file.", matches: [match(2, 7)] },
    ]);
  });

  it("gives each part its own matches", () => {
    const parts = [
      part("First blcok.", 0),
      part("Second blokc, two errors here.", 13),
    ];

    expect(
      splitMatches([match(6, 5), match(20, 5), match(27, 3)], parts),
    ).toEqual([
      { text: "First blcok.", matches: [match(6, 5)] },
      {
        text: "Second blokc, two errors here.",
        matches: [match(7, 5), match(14, 3)],
      },
    ]);
  });

  it("keeps a part with no match at all in the result", () => {
    // A paragraph found clean must be remembered as clean, or it is sent again at every pass.
    const parts = [part("All good here.", 0), part("A blcok.", 15)];

    expect(splitMatches([match(17, 5)], parts)).toEqual([
      { text: "All good here.", matches: [] },
      { text: "A blcok.", matches: [match(2, 5)] },
    ]);
  });

  it("keeps everything of a match but its offset", () => {
    const given = {
      ...match(22, 7),
      message: "This sentence does not start with an uppercase letter.",
    };
    const parts = [
      part("Something before.", 0),
      part("the chateau burns.", 18),
    ];

    const [, second] = splitMatches([given], parts);

    expect(second.matches).toEqual([{ ...given, offset: 4 }]);
    expect(covered(second.text, second.matches[0])).toBe("chateau");
  });

  it("gives a part its text untouched, spaces included", () => {
    // The cache is keyed by the paragraph's exact text: trimmed on the way back, the entry would
    // never be found again and the paragraph would be sent at every pass.
    const parts = [part("  Indented line.  ", 0), part("Next.", 19)];

    expect(splitMatches([match(2, 8)], parts)).toEqual([
      { text: "  Indented line.  ", matches: [match(2, 8)] },
      { text: "Next.", matches: [] },
    ]);
  });

  it("follows the parts, whatever order the matches came in", () => {
    const parts = [part("First blcok.", 0), part("Second blokc.", 13)];

    expect(splitMatches([match(20, 5), match(6, 5)], parts)).toEqual([
      { text: "First blcok.", matches: [match(6, 5)] },
      { text: "Second blokc.", matches: [match(7, 5)] },
    ]);
  });

  it("files a match touching either edge of a part under it", () => {
    const parts = [part("First part.", 0), part("Second part.", 12)];

    expect(splitMatches([match(12, 6), match(21, 3)], parts)).toEqual([
      { text: "First part.", matches: [] },
      { text: "Second part.", matches: [match(0, 6), match(9, 3)] },
    ]);
    expect(splitMatches([match(0, 11)], parts)[0].matches).toEqual([
      match(0, 11),
    ]);
  });

  it("drops a match straddling two parts", () => {
    // It covers text of both, so it belongs to neither: filed under one it would mark words the
    // server never flagged.
    const parts = [part("First part.", 0), part("Second part.", 12)];

    expect(splitMatches([match(6, 10)], parts)).toEqual([
      { text: "First part.", matches: [] },
      { text: "Second part.", matches: [] },
    ]);
  });

  it("drops a match on the separator between two parts", () => {
    // The separator belongs to no paragraph: the chunking added it to join them.
    const parts = [part("First part.", 0), part("Second part.", 12)];

    expect(
      splitMatches([match(11, 1)], parts).flatMap((entry) => entry.matches),
    ).toEqual([]);
    expect(
      splitMatches([match(11, 3)], parts).flatMap((entry) => entry.matches),
    ).toEqual([]);
  });

  it("drops a match past the end of the last part", () => {
    const parts = [part("First part.", 0), part("Second part.", 12)];

    expect(
      splitMatches([match(24, 3)], parts).flatMap((entry) => entry.matches),
    ).toEqual([]);
    expect(
      splitMatches([match(20, 10)], parts).flatMap((entry) => entry.matches),
    ).toEqual([]);
  });

  it("gives one entry per part for an empty match list", () => {
    expect(splitMatches([], [part("One.", 0), part("Two.", 5)])).toEqual([
      { text: "One.", matches: [] },
      { text: "Two.", matches: [] },
    ]);
  });

  it("gives nothing for no part", () => {
    expect(splitMatches([], [])).toEqual([]);
    expect(splitMatches([match(0, 4)], [])).toEqual([]);
  });

  it("never touches the matches it is given", () => {
    // A shift applied to the caller's own object would poison the cache about to be filled from it.
    const given = [match(15, 7), match(6, 5)];
    const parts = [part("Hello wrold.", 0), part("I recieve the file.", 13)];

    const split = splitMatches(given, parts);

    expect(given).toEqual([match(15, 7), match(6, 5)]);
    expect(split[1].matches[0]).not.toBe(given[0]);
    expect(splitMatches(given, parts)).toEqual(split);
  });
});

describe("missingBlocks", () => {
  it("asks for everything when the cache is empty", () => {
    expect(
      missingBlocks([block("One.", 0), block("Two.", 5)], new Map()),
    ).toEqual(["One.", "Two."]);
  });

  it("asks for nothing when the cache holds every block", () => {
    const cache = new Map([
      ["One.", []],
      ["Two.", [match(0, 4)]],
    ]);

    expect(missingBlocks([block("One.", 0), block("Two.", 5)], cache)).toEqual(
      [],
    );
  });

  it("asks only for the blocks the cache misses, and writes nothing", () => {
    const cache = new Map([
      ["Known.", [match(0, 6)]],
      ["Gone.", [match(0, 5)]],
    ]);

    const blocks = [block("New.", 0), block("Known.", 5), block("Newer.", 12)];

    expect(missingBlocks(blocks, cache)).toEqual(["New.", "Newer."]);
    // An entry added here would answer for a block the server never saw.
    expect([...cache.keys()]).toEqual(["Known.", "Gone."]);
  });

  it("asks once for two identical blocks", () => {
    const repeated = "Same paragraph twice.";

    const blocks = [
      block(repeated, 0),
      block("Between.", 23),
      block(repeated, 33),
    ];

    expect(missingBlocks(blocks, new Map())).toEqual([repeated, "Between."]);
  });

  it("does not ask again for a block cached as clean", () => {
    // A clean paragraph is the common case, and reading the entry rather than its contents is what
    // keeps it from being sent at every pass.
    const cache = new Map([["Nothing wrong here.", []]]);

    expect(missingBlocks([block("Nothing wrong here.", 0)], cache)).toEqual([]);
  });

  it("asks for nothing without blocks", () => {
    expect(missingBlocks([], new Map())).toEqual([]);
    expect(missingBlocks([], new Map([["One.", [match(0, 4)]]]))).toEqual([]);
  });
});

describe("matchesForBlocks", () => {
  it("keeps the offset of a match of a block at the start", () => {
    const cache = new Map([["Hello wrold.", [match(6, 5)]]]);

    expect(matchesForBlocks([block("Hello wrold.", 0)], cache)).toEqual([
      match(6, 5),
    ]);
  });

  it("shifts a match by the start of its block", () => {
    const cache = new Map([["I recieve the file.", [match(2, 7)]]]);

    expect(matchesForBlocks([block("I recieve the file.", 13)], cache)).toEqual(
      [match(15, 7)],
    );
    // Far into a long document, where a wrong base is not off by one but off by everything.
    expect(
      matchesForBlocks([block("I recieve the file.", 4096)], cache),
    ).toEqual([match(4098, 7)]);
  });

  it("follows the blocks and shifts each by its own start", () => {
    const cache = new Map([
      ["First blcok.", [match(6, 5)]],
      ["Second blokc, two errors here.", [match(7, 5), match(14, 3)]],
    ]);
    const blocks = [
      block("First blcok.", 0),
      block("Second blokc, two errors here.", 14),
    ];

    expect(matchesForBlocks(blocks, cache)).toEqual([
      match(6, 5),
      match(21, 5),
      match(28, 3),
    ]);
    expect(
      matchesForBlocks([blocks[1], blocks[0]], cache).map(
        (found) => found.offset,
      ),
    ).toEqual([21, 28, 6]);
  });

  it("places a match of a later part by that part", () => {
    const document = "Call `getUser()` before the lop.";
    const blocks = blocksOf(document, "markdown");
    const cache = new Map([
      [blocks[0].text, [match(blocks[0].text.indexOf("lop"), 3)]],
    ]);

    const [found] = matchesForBlocks(blocks, cache);

    expect(covered(document, found)).toBe("lop");
  });

  it("places nothing for a match over the separator put where the code was", () => {
    // It covers prose on both sides of the code, and placed anywhere it would mark the code too.
    const blocks = blocksOf("Call `getUser()` before the lop.", "markdown");
    const cache = new Map([[blocks[0].text, [match(0, 12)]]]);

    expect(matchesForBlocks(blocks, cache)).toEqual([]);
  });

  it("places nothing for a block the cache does not hold", () => {
    // It is waiting for its own request, and must not borrow its neighbour's matches meanwhile.
    const cache = new Map([["Known blcok.", [match(6, 5)]]]);

    const blocks = [
      block("Never seen, just typed.", 0),
      block("Known blcok.", 25),
    ];

    expect(matchesForBlocks(blocks, cache)).toEqual([match(31, 5)]);
  });

  it("places nothing for a block cached as clean", () => {
    const cache = new Map([
      ["All good here.", []],
      ["A blcok.", [match(2, 5)]],
    ]);

    const blocks = [block("All good here.", 0), block("A blcok.", 16)];

    expect(matchesForBlocks(blocks, cache)).toEqual([match(18, 5)]);
  });

  it("leaves the cached matches untouched, twice in a row", () => {
    // A shift applied to the cached object would double on the second pass and poison the cache
    // for the whole session.
    const cached = [match(2, 7)];
    const cache = new Map([["I recieve the file.", cached]]);
    const blocks = [block("I recieve the file.", 13)];

    const first = matchesForBlocks(blocks, cache);
    const second = matchesForBlocks(blocks, cache);

    expect(first).toEqual([match(15, 7)]);
    expect(second).toEqual(first);
    expect(cached).toEqual([match(2, 7)]);
    expect(first[0]).not.toBe(cached[0]);
  });

  it("keeps everything of a match but its offset", () => {
    const cached = {
      ...match(4, 7),
      replacements: ["Chateau", "Château"],
      ruleId: "UPPERCASE_SENTENCE_START",
    };
    const cache = new Map([["the chateau burns.", [cached]]]);

    expect(matchesForBlocks([block("the chateau burns.", 30)], cache)).toEqual([
      { ...cached, offset: 34 },
    ]);
  });

  it("places the matches of two identical blocks each its own way", () => {
    const repeated = "Same wrold twice.";
    const cache = new Map([[repeated, [match(5, 5)]]]);

    const blocks = [block(repeated, 0), block(repeated, 19)];

    expect(matchesForBlocks(blocks, cache)).toEqual([
      match(5, 5),
      match(24, 5),
    ]);
  });

  it("places nothing without blocks or without a cache", () => {
    expect(matchesForBlocks([], new Map())).toEqual([]);
    expect(matchesForBlocks([], new Map([["One.", [match(0, 4)]]]))).toEqual(
      [],
    );
    expect(matchesForBlocks([block("One.", 0)], new Map())).toEqual([]);
  });

  // After a correction the paragraph's text has changed, so the cache knows nothing about it until
  // the server answers. The matches moved by the correction stand in meanwhile, from a second map
  // asked only where the cache is silent: a guess never outlives the answer.

  it("asks the fallback about a block the cache does not hold", () => {
    const cache = new Map([["Hello wrold.", [match(6, 5)]]]);
    const fallback = new Map([["I recieve the file.", [match(2, 7)]]]);
    const blocks = [block("Hello wrold.", 0), block("I recieve the file.", 14)];

    expect(matchesForBlocks(blocks, cache, fallback)).toEqual([
      match(6, 5),
      match(16, 7),
    ]);
  });

  it("prefers the cache to the fallback for the same block", () => {
    const corrected = "I receive the file.";
    const cache = new Map([[corrected, [match(14, 4)]]]);
    const fallback = new Map([[corrected, [match(2, 7)]]]);

    expect(matchesForBlocks([block(corrected, 13)], cache, fallback)).toEqual([
      match(27, 4),
    ]);
  });

  it("takes a block cached as clean for an answer, and asks the fallback nothing", () => {
    const corrected = "I receive the file.";
    const cache = new Map([[corrected, []]]);
    const fallback = new Map([[corrected, [match(2, 7)]]]);

    expect(matchesForBlocks([block(corrected, 0)], cache, fallback)).toEqual(
      [],
    );
  });

  it("places nothing for a block neither map holds", () => {
    const cache = new Map([["Hello wrold.", [match(6, 5)]]]);
    const fallback = new Map([["I recieve the file.", [match(2, 7)]]]);

    expect(
      matchesForBlocks([block("Never seen, just typed.", 0)], cache, fallback),
    ).toEqual([]);
  });

  it("leaves the fallback untouched, twice in a row", () => {
    const guessed = [match(2, 7)];
    const fallback = new Map([["I recieve the file.", guessed]]);
    const blocks = [block("I recieve the file.", 13)];

    expect(matchesForBlocks(blocks, new Map(), fallback)).toEqual([
      match(15, 7),
    ]);
    expect(matchesForBlocks(blocks, new Map(), fallback)).toEqual([
      match(15, 7),
    ]);
    expect(guessed).toEqual([match(2, 7)]);
  });
});

describe("prune", () => {
  it("keeps the entries the blocks still name and drops the others", () => {
    // Every edit of a paragraph leaves its previous text behind, and the cache would grow with the
    // session instead of staying the size of the document.
    const kept = [match(6, 5)];
    const cache = new Map([
      ["Still there.", kept],
      ["Edited away.", [match(0, 6)]],
    ]);

    const pruned = prune(cache, [
      block("Still there.", 0),
      block("Typed since.", 14),
    ]);

    expect(pruned).toBeInstanceOf(Map);
    expect([...pruned.keys()]).toEqual(["Still there."]);
    expect(pruned.get("Still there.")).toBe(kept);
  });

  it("never touches the cache it is given", () => {
    const cache = new Map([
      ["Still there.", [match(6, 5)]],
      ["Edited away.", [match(0, 6)]],
    ]);

    const pruned = prune(cache, [block("Still there.", 0)]);

    expect(pruned).not.toBe(cache);
    expect([...cache.keys()]).toEqual(["Still there.", "Edited away."]);
  });

  it("keeps the single entry of a repeated block", () => {
    const repeated = "Same paragraph twice.";
    const cache = new Map([
      [repeated, [match(5, 9)]],
      ["Gone.", []],
    ]);

    expect([
      ...prune(cache, [block(repeated, 0), block(repeated, 23)]).keys(),
    ]).toEqual([repeated]);
  });

  it("gives an empty map for no block, or for an empty cache", () => {
    expect(prune(new Map([["One.", [match(0, 4)]]]), []).size).toBe(0);
    expect(prune(new Map(), [block("One.", 0)]).size).toBe(0);
  });

  it("invents nothing for a block the cache never held", () => {
    const cache = new Map([["Known.", [match(0, 6)]]]);

    const pruned = prune(cache, [
      block("Known.", 0),
      block("Never checked.", 8),
    ]);

    expect(pruned.has("Never checked.")).toBe(false);
  });
});

describe("matchAt", () => {
  const first = match(4, 3, "First problem");
  const second = match(10, 4, "Second problem");
  const pair = [first, second];

  it.each([
    [-1, null, "before the text"],
    [0, null, "before the first match"],
    [3, null, "just before the first match"],
    [4, first, "on the first character of the first match"],
    [5, first, "inside the first match"],
    [6, first, "on the last character of the first match"],
    [7, null, "just after the first match"],
    [8, null, "between the two matches"],
    [10, second, "on the first character of the second match"],
    [13, second, "on the last character of the second match"],
    [14, null, "just after the second match"],
    [1000, null, "far past the last match"],
  ])("answers at offset %i, %s", (offset, expected, _label) => {
    // A span stops before its end, so a position exactly where a match ends is on the next word.
    expect(matchAt(pair, offset)).toBe(expected);
  });

  it("hands back the match itself, not a copy", () => {
    expect(matchAt(pair, 5)).toBe(first);
  });

  it("finds nothing without matches", () => {
    expect(matchAt([], 0)).toBeNull();
    expect(matchAt([], -1)).toBeNull();
  });

  it("answers the first of two matches covering the same offset", () => {
    // The server does return overlapping rules, and the order it sent them in decides.
    const whole = match(0, 10, "The whole phrase");
    const word = match(3, 2, "One word of it");

    expect(matchAt([whole, word], 3)).toBe(whole);
    expect(matchAt([word, whole], 3)).toBe(word);
    expect(matchAt([word, whole], 5)).toBe(whole);
  });

  it("lets a match of length zero cover nothing, nor hide another", () => {
    const nothing = match(5, 0, "Nothing to mark");
    const real = match(3, 4, "A real one");

    expect(matchAt([nothing], 5)).toBeNull();
    expect(matchAt([nothing, real], 5)).toBe(real);
  });

  it.each(NOT_NUMBERS)(
    "finds nothing at an offset that is no finite number (%s)",
    (_label, offset) => {
      // A numeric string would otherwise compare as the number it looks like.
      expect(matchAt(pair, untyped(offset))).toBeNull();
    },
  );
});

describe("blockAt", () => {
  const blocks = [block("One.", 0), block("Two.", 6), block("Three.", 12)];

  it.each([
    [-1, null, "before the text"],
    [0, 0, "on the first character of the first block"],
    [3, 0, "on the last character of the first block"],
    [4, null, "just after the first block"],
    [5, null, "on the blank line between two blocks"],
    [6, 1, "on the first character of a later block"],
    [9, 1, "on the last character of a later block"],
    [12, 2, "on the first character of the last block"],
    [17, 2, "on the last character of the last block"],
    [18, null, "just past the last block"],
    [1000, null, "far past the text"],
  ])("answers at offset %i, %s", (offset, expected, _label) => {
    // Nothing was sent for what lies between two blocks, and nothing can be corrected there.
    const found = blockAt(blocks, offset);

    expect(found?.block ?? null).toBe(
      expected === null ? null : blocks[expected],
    );
  });

  it("hands back the block itself and the offset inside its text", () => {
    // The text is the key the moved matches are filed under, and the offset is what makes the
    // replaced span relative to it.
    const found = blockAt(blocks, 8);

    expect(found?.block).toBe(blocks[1]);
    expect(found?.offset).toBe(2);
  });

  it("turns an offset in a later part into an offset in the text that was sent", () => {
    const document = "Call `getUser()` before the lop.";
    const blocks = blocksOf(document, "markdown");
    const at = document.indexOf("lop");

    const found = blockAt(blocks, at);

    expect(found?.block).toBe(blocks[0]);
    expect(found?.block.text.slice(found.offset, found.offset + 3)).toBe("lop");
  });

  it("finds no block in the code a paragraph holds", () => {
    const document = "Call `getUser()` before the lop.";

    expect(
      blockAt(blocksOf(document, "markdown"), document.indexOf("getUser")),
    ).toBeNull();
  });

  it("finds nothing in an empty list", () => {
    expect(blockAt([], 0)).toBeNull();
  });

  it.each(NOT_NUMBERS)(
    "finds nothing at an offset that is no finite number (%s)",
    (_label, offset) => {
      expect(blockAt(blocks, untyped(offset))).toBeNull();
    },
  );
});

describe("afterReplacement", () => {
  // Five characters at ten, made seven.
  const AT = 10;
  const LENGTH = 5;
  const VALUE = "correct";

  it.each([
    ["a match before the span", match(2, 3), 2],
    ["a match ending exactly where the span starts", match(5, 5), 5],
    ["a match touching the span's first character", match(8, 3), null],
    ["a match starting before and ending inside", match(8, 4), null],
    ["a match exactly on the span, the corrected one", match(10, 5), null],
    ["a match inside the span", match(11, 2), null],
    ["a match starting inside and ending after", match(12, 6), null],
    ["a match touching the span's last character", match(14, 3), null],
    ["a match containing the span", match(8, 10), null],
    ["a match starting exactly where the span ends", match(15, 4), 17],
    ["a match after the span", match(20, 3), 22],
  ])("sorts %s", (_label, given, expected) => {
    // What survives past the span moves by two. What overlapped it described text that is gone,
    // and marking it again would mark a word nothing was said about.
    const found = afterReplacement([given], AT, LENGTH, VALUE);

    expect(found).toEqual(
      expected === null ? [] : [{ ...given, offset: expected }],
    );
  });

  it("sorts a whole paragraph's matches in one call, in the order given", () => {
    const given = [
      match(20, 3),
      match(2, 3),
      match(5, 5),
      match(8, 4),
      match(10, 5),
      match(12, 6),
      match(15, 4),
    ];

    expect(
      afterReplacement(given, AT, LENGTH, VALUE).map((found) => found.offset),
    ).toEqual([22, 2, 5, 17]);
  });

  it.each([
    ["longer than what it replaces", "correction", 20],
    ["shorter than what it replaces", "fix", 13],
    ["of the same length, which shifts nothing", "fixed", 15],
    ["the empty string, which deletes the span", "", 10],
  ])("moves what follows a text %s", (_label, value, moved) => {
    expect(
      afterReplacement([match(2, 3), match(15, 4)], AT, LENGTH, value),
    ).toEqual([match(2, 3), { ...match(15, 4), offset: moved }]);
  });

  it("moves what follows an insertion by its whole length, and drops what it splits", () => {
    // A word with something written into the middle of it is not the word the server flagged.
    const given = [
      match(2, 3),
      match(5, 5),
      match(8, 5),
      match(10, 4),
      match(20, 3),
    ];

    expect(afterReplacement(given, AT, 0, "and ")).toEqual([
      match(2, 3),
      match(5, 5),
      { ...match(10, 4), offset: 14 },
      { ...match(20, 3), offset: 24 },
    ]);
  });

  it("gives an empty list for an empty list", () => {
    expect(afterReplacement([], AT, LENGTH, VALUE)).toEqual([]);
  });

  it("never touches the matches it is given", () => {
    const given = [match(2, 3), match(10, 5), match(20, 3)];

    const found = afterReplacement(given, AT, LENGTH, VALUE);

    expect(given).toEqual([match(2, 3), match(10, 5), match(20, 3)]);
    expect(found[0]).not.toBe(given[0]);
  });

  it.each([
    ["undefined", undefined],
    ["null", null],
    ["a string", "recieve"],
    ["a number", 3],
    ["an object", {}],
    ["a single match rather than a list", match(20, 3)],
    ["a map", new Map([["Hello wrold.", [match(6, 5)]]])],
  ])("gives nothing for matches that are no list (%s)", (_label, matches) => {
    expect(
      afterReplacement(untyped<TestMatch[]>(matches), AT, LENGTH, VALUE),
    ).toEqual([]);
  });

  it.each([...NOT_NUMBERS, ["a negative number", -1] as [string, unknown]])(
    "gives nothing at an offset that is unusable (%s)",
    (_label, offset) => {
      expect(
        afterReplacement([match(20, 3)], untyped(offset), LENGTH, VALUE),
      ).toEqual([]);
    },
  );

  it.each([...NOT_NUMBERS, ["a negative number", -1] as [string, unknown]])(
    "gives nothing over a length that is unusable (%s)",
    (_label, length) => {
      expect(
        afterReplacement([match(20, 3)], AT, untyped(length), VALUE),
      ).toEqual([]);
    },
  );

  it.each([
    ["undefined", undefined],
    ["null", null],
    ["a number", 5],
    ["an object", {}],
    ["an array holding a string", ["correct"]],
  ])("gives nothing for a value that is no string (%s)", (_label, value) => {
    // Without a text there is no length to shift by, and a guessed one would move every match onto
    // the wrong word.
    expect(
      afterReplacement([match(20, 3)], AT, LENGTH, untyped(value)),
    ).toEqual([]);
  });
});

describe("a pass, end to end", () => {
  it("places each cached match on its word in the document", () => {
    const document =
      "# Title\n\nHello wrold.\n\n```\nnot prose\n```\n\nI recieve the file tomorrow.\n";
    const blocks = blocksOf(document, "markdown");
    const cache = new Map([
      ["# Title", []],
      ["Hello wrold.", [match(6, 5)]],
      ["I recieve the file tomorrow.", [match(2, 7)]],
    ]);

    const found = matchesForBlocks(blocks, cache);

    expect(found.map((one) => covered(document, one))).toEqual([
      "wrold",
      "recieve",
    ]);
  });

  it("asks the server about the edited paragraph only", () => {
    const before = "Hello wrold.\n\nI recieve the file tomorrow.\n";
    const after =
      "Hello wrold.\n\nI receive the file tomorrow.\n\nSent from my desk.\n";
    const cache = new Map([
      ["Hello wrold.", [match(6, 5)]],
      ["I recieve the file tomorrow.", [match(2, 7)]],
    ]);

    expect(missingBlocks(blocksOf(before, "markdown"), new Map())).toEqual([
      "Hello wrold.",
      "I recieve the file tomorrow.",
    ]);

    const blocks = blocksOf(after, "markdown");

    // Only what changed and what is new leaves the machine, and the untouched paragraph keeps its
    // mark meanwhile.
    expect(missingBlocks(blocks, cache)).toEqual([
      "I receive the file tomorrow.",
      "Sent from my desk.",
    ]);
    expect(
      matchesForBlocks(blocks, cache).map((found) => covered(after, found)),
    ).toEqual(["wrold"]);
    expect([...prune(cache, blocks).keys()]).toEqual(["Hello wrold."]);
  });

  it("files a chunked answer paragraph by paragraph, and places it right", () => {
    const document =
      "Hello wrold.\n\nNothing wrong with this one.\n\nI recieve the file tomorrow.";
    const blocks = blocksOf(document, "markdown");
    // Small enough to cut the document, as the real limit does on a long one.
    const chunks = chunkBlocks(missingBlocks(blocks, new Map()), 45);
    const answers = [[match(6, 5)], [match(2, 7)]];

    expect(chunks.map((chunk) => chunk.text)).toEqual([
      "Hello wrold.\nNothing wrong with this one.",
      "I recieve the file tomorrow.",
    ]);

    const cache = new Map<string, TestMatch[]>();
    chunks.forEach((chunk, index) => {
      for (const entry of splitMatches(answers[index], chunk.parts))
        cache.set(entry.text, entry.matches);
    });

    // Every paragraph is remembered, the clean one included, so the next pass has nothing to ask.
    expect(missingBlocks(blocks, cache)).toEqual([]);
    const found = matchesForBlocks(blocks, cache);

    expect(found.map((one) => covered(document, one))).toEqual([
      "wrold",
      "recieve",
    ]);
  });

  it("places nothing for a match the server spread over two paragraphs", () => {
    // A rule on sentence casing fires across the separator: placed anywhere, it would mark text it
    // does not cover.
    const blocks = blocksOf("A first line\n\na second one.", "markdown");
    const [chunk] = chunkBlocks(missingBlocks(blocks, new Map()), 100);
    const cache = new Map<string, TestMatch[]>();
    for (const entry of splitMatches([match(10, 5)], chunk.parts))
      cache.set(entry.text, entry.matches);

    expect([...cache.keys()]).toEqual(["A first line", "a second one."]);
    expect(matchesForBlocks(blocks, cache)).toEqual([]);
  });

  it("asks once for two paragraphs that differ only by their code, and places each its own way", () => {
    // What is sent is the prose alone, so a change inside the code costs no request.
    const document =
      "Call `a()` before the lop.\n\nCall `longer()` before the lop.";
    const blocks = blocksOf(document, "markdown");

    expect(missingBlocks(blocks, new Map())).toEqual([
      "Call \n before the lop.",
    ]);

    const sent = "Call \n before the lop.";
    const cache = new Map([[sent, [match(sent.indexOf("lop"), 3)]]]);
    const found = matchesForBlocks(blocks, cache);

    expect(found.map((one) => covered(document, one))).toEqual(["lop", "lop"]);
    expect(found[0].offset).not.toBe(found[1].offset);
  });

  it("keeps the other mistakes of a corrected paragraph on their own words", () => {
    const before = "Hello wrold.\n\nWe have alot of fiels here.";
    const blocks = blocksOf(before, "markdown");
    const paragraph = "We have alot of fiels here.";
    const cache = new Map([
      ["Hello wrold.", [match(6, 5)]],
      [paragraph, [match(8, 4), match(16, 5)]],
    ]);

    // The writer takes "a lot" for "alot", one character longer.
    const at = before.indexOf("alot");
    const after = `${before.slice(0, at)}a lot${before.slice(at + 4)}`;
    const corrected = blockAt(blocks, at);
    const written = blockAt(blocksOf(after, "markdown"), at);
    const fallback = new Map<string, TestMatch[]>();
    if (corrected !== null && written !== null) {
      const known = cache.get(corrected.block.text) ?? [];
      fallback.set(
        written.block.text,
        afterReplacement(known, corrected.offset, 4, "a lot"),
      );
    }

    // The corrected paragraph is unknown to the cache now, and its remaining mistake still stands
    // on its word, moved by one, until the server answers.
    expect(missingBlocks(blocksOf(after, "markdown"), cache)).toEqual([
      "We have a lot of fiels here.",
    ]);
    const found = matchesForBlocks(
      blocksOf(after, "markdown"),
      cache,
      fallback,
    );

    expect(found.map((one) => covered(after, one))).toEqual(["wrold", "fiels"]);
  });
});
