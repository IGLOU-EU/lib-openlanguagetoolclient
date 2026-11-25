// SPDX-License-Identifier: LGPL-3.0-or-later
// Copyright (C) 2026 Adrien Kara

import { describe, expect, it } from "vitest";
import {
  answering,
  answerOf,
  loadAnswer,
  type Respond,
  recorder,
  settle,
  untyped,
} from "../test/helpers.js";
import type { Span } from "./blocks.js";
import type { Mistake, PassOutcome, Picture } from "./document-check.js";
import {
  type Change,
  createSelectionCheck,
  listingOf,
  type SelectionCheck,
  spanAfter,
} from "./selection-check.js";
import { DEFAULTS, DETECT_LANGUAGE, type Settings } from "./settings.js";

// A selection check reads what the writer selected, whatever the file and whatever it holds, so
// nothing of it is cut and nothing outside it is sent, not even what lies between two selections.
// The spans are the one thing it keeps of the document between two reads, and each follows the
// edits of the text until one cuts across an edge, which is when that selection is no longer the
// text the writer asked about. The server is the recorder of the document check's suite,
// answering with real captures.

const SERVER = "https://lt.example/v2";
const DONE: PassOutcome = { state: "done", failure: null };

const errors = loadAnswer("fr-errors.json");
const clean = loadAnswer("fr-clean.json");

const FRENCH: Settings = { ...DEFAULTS, url: SERVER, language: "fr" };

/** The text once the span at `at` was replaced by `value`, as an edit or a correction writes it. */
function replaced(
  before: string,
  at: number,
  length: number,
  value: string,
): string {
  return `${before.slice(0, at)}${value}${before.slice(at + length)}`;
}

/** The span a selected text covers in the document, from its first occurrence. */
function spanOf(text: string, selected: string): Span {
  return { offset: text.indexOf(selected), length: selected.length };
}

interface Setup {
  text: string;
  spans: readonly Span[];
  settings?: Settings;
  forced?: string | null;
  /** Null for a server that waits for the test to answer. */
  respond?: Respond | null;
}

/** A selection over a document whose text the test edits, as a writer would between two reads. */
function setup({
  text,
  spans,
  settings = FRENCH,
  forced,
  respond = answering("fr-errors.json"),
}: Setup) {
  const page = { text };
  const server = recorder(respond ?? undefined);
  const selection = createSelectionCheck({
    settings,
    check: server.check,
    read: () => page.text,
    spans,
    forced,
  });
  return { page, server, selection };
}

/** Writes an edit into the page and tells the selection of it, as the add-on does for an event. */
function edit(
  page: { text: string },
  selection: SelectionCheck,
  change: Change,
): boolean {
  page.text = replaced(page.text, change.offset, change.length, change.text);
  return selection.moved([change]);
}

const placed = (picture: Picture): [string, number][] =>
  picture.mistakes.map((mistake) => [mistake.text, mistake.offset]);

describe("spanAfter", () => {
  // Characters 10 to 30.
  const SPAN: Span = { offset: 10, length: 20 };
  const change = (offset: number, length: number, text: string): Change => ({
    offset,
    length,
    text,
  });

  it("leaves the span as it is without a change", () => {
    expect(spanAfter(SPAN, [])).toEqual(SPAN);
  });

  it.each<[string, Change, Span]>([
    [
      "a replacement before it",
      change(2, 1, "abcd"),
      { offset: 13, length: 20 },
    ],
    ["a deletion before it", change(0, 5, ""), { offset: 5, length: 20 }],
    [
      "an insertion exactly at its start",
      change(10, 0, "xy"),
      { offset: 12, length: 20 },
    ],
    [
      "a deletion ending exactly at its start",
      change(8, 2, ""),
      { offset: 8, length: 20 },
    ],
  ])(
    "moves the span by what %s adds or takes away",
    (_label, before, moved) => {
      expect(spanAfter(SPAN, [before])).toEqual(moved);
    },
  );

  it.each<[string, Change]>([
    ["a replacement after it", change(35, 3, "x")],
    ["an insertion exactly at its end", change(30, 0, "x")],
    ["a deletion starting exactly at its end", change(30, 5, "")],
  ])("leaves the span alone for %s", (_label, later) => {
    expect(spanAfter(SPAN, [later])).toEqual(SPAN);
  });

  it.each<[string, Change, Span]>([
    [
      "a replacement in its middle",
      change(15, 2, "abcde"),
      { offset: 10, length: 23 },
    ],
    [
      "an insertion in its middle",
      change(20, 0, "abc"),
      { offset: 10, length: 23 },
    ],
    [
      "a deletion at its very start",
      change(10, 3, ""),
      { offset: 10, length: 17 },
    ],
    [
      "a deletion at its very end",
      change(27, 3, ""),
      { offset: 10, length: 17 },
    ],
    [
      "a replacement of the whole span",
      change(10, 20, "short"),
      { offset: 10, length: 5 },
    ],
  ])("changes the length of the span for %s", (_label, inside, moved) => {
    expect(spanAfter(SPAN, [inside])).toEqual(moved);
  });

  it.each<[string, Change]>([
    ["across its start", change(8, 4, "x")],
    ["across its end", change(28, 4, "")],
    ["over the whole span and beyond", change(5, 30, "x")],
    ["from before its start to its end", change(9, 21, "")],
    ["from its start to beyond its end", change(10, 21, "")],
  ])("answers null for a change %s", (_label, cut) => {
    // The text the writer asked about is no longer what the span covers.
    expect(spanAfter(SPAN, [cut])).toBeNull();
  });

  it.each<[string, Change[]]>([
    ["the whole span deleted", [change(10, 20, "")]],
    [
      "both of its halves deleted in one event",
      [change(10, 10, ""), change(20, 10, "")],
    ],
  ])("answers null for a span left empty: %s", (_label, emptying) => {
    expect(spanAfter(SPAN, emptying)).toBeNull();
  });

  it("weighs every change of one event against the span as it was, whatever their order", () => {
    // Before it, two characters become four. Inside it, one goes. After it, two arrive.
    const changes = [
      change(0, 2, "abcd"),
      change(15, 1, ""),
      change(40, 0, "zz"),
    ];

    expect(spanAfter(SPAN, changes)).toEqual({ offset: 12, length: 19 });
    expect(spanAfter(SPAN, [...changes].reverse())).toEqual({
      offset: 12,
      length: 19,
    });
  });

  it("answers null when one change of several cuts across an edge", () => {
    expect(
      spanAfter(SPAN, [
        change(0, 1, "x"),
        change(28, 4, ""),
        change(40, 0, "y"),
      ]),
    ).toBeNull();
  });

  it("leaves the span and the changes it is given alone", () => {
    const span = { ...SPAN };
    const changes = [change(0, 2, "abcd"), change(15, 1, "")];
    const before = structuredClone(changes);

    spanAfter(span, changes);

    expect(span).toEqual(SPAN);
    expect(changes).toEqual(before);
  });

  // Nothing in the library throws for a stale pass, so what is no span or no change answers null.
  const HOSTILE_SPANS: [string, unknown][] = [
    ["null", null],
    ["undefined", undefined],
    ["a number", 10],
    ["an empty span", { offset: 10, length: 0 }],
    ["a negative offset", { offset: -1, length: 5 }],
    ["a negative length", { offset: 10, length: -5 }],
    ["an offset that is no integer", { offset: 1.5, length: 5 }],
    ["a length that is NaN", { offset: 10, length: Number.NaN }],
    ["an infinite length", { offset: 10, length: Number.POSITIVE_INFINITY }],
    ["an offset that is a string", { offset: "10", length: 5 }],
  ];

  it.each(HOSTILE_SPANS)(
    "answers null for a span that is %s",
    (_label, span) => {
      expect(spanAfter(untyped<Span>(span), [])).toBeNull();
    },
  );

  const HOSTILE_CHANGES: [string, unknown][] = [
    ["null", null],
    ["undefined", undefined],
    ["one change outside an array", change(0, 0, "x")],
    ["a string", "x"],
    ["an array holding null", [null]],
    ["a change with a negative offset", [{ offset: -1, length: 0, text: "x" }]],
    ["a change with a negative length", [{ offset: 0, length: -1, text: "x" }]],
    [
      "a change whose offset is no integer",
      [{ offset: 0.5, length: 0, text: "x" }],
    ],
    [
      "a change whose length is NaN",
      [{ offset: 0, length: Number.NaN, text: "x" }],
    ],
    ["a change whose text is no string", [{ offset: 0, length: 0, text: 3 }]],
    ["a change without its text", [{ offset: 0, length: 0 }]],
  ];

  it.each(HOSTILE_CHANGES)(
    "answers null for changes that are %s",
    (_label, changes) => {
      expect(spanAfter(SPAN, untyped<Change[]>(changes))).toBeNull();
    },
  );

  it("never throws, whatever it is given", () => {
    for (const [, span] of HOSTILE_SPANS) {
      for (const [, changes] of HOSTILE_CHANGES) {
        expect(() =>
          spanAfter(untyped<Span>(span), untyped<Change[]>(changes)),
        ).not.toThrow();
      }
    }
  });
});

describe("createSelectionCheck", () => {
  const DOCUMENT = `Avant.\n\n${errors.text}\n\nAprès.\n`;
  const SELECTED = spanOf(DOCUMENT, errors.text);

  describe("pass", () => {
    it("sends the text of the span as it stands, front matter and code included", async () => {
      // A Markdown check cuts all of it, which is why the writer selected it.
      const selected =
        "---\ntitle: Je voudrais un cafe.\n---\n```\nnpm ci\n```";
      const text = `${selected}\n\nLa suite.\n`;
      const { server, selection } = setup({
        text,
        spans: [spanOf(text, selected)],
      });

      expect(await selection.pass()).toEqual(DONE);
      expect(server.requests()).toEqual([[selected, "fr"]]);
    });

    it("sends nothing of the document outside the span", async () => {
      const text = `${errors.text}\n\n${clean.text}\n\n${errors.text}`;
      const { server, selection } = setup({
        text,
        spans: [
          { offset: text.lastIndexOf(errors.text), length: errors.text.length },
        ],
      });

      await selection.pass();

      expect(server.requests()).toEqual([[errors.text, "fr"]]);
    });

    it("asks again only about the paragraph of the span an edit touched", async () => {
      const selected = `${clean.text}\n\n${errors.text}`;
      const text = `Avant.\n\n${selected}\n\nAprès.`;
      const { page, server, selection } = setup({
        text,
        spans: [spanOf(text, selected)],
      });
      await selection.pass();

      const at = text.indexOf("hier");
      expect(
        edit(page, selection, { offset: at, length: 4, text: "avant-hier" }),
      ).toBe(true);
      await selection.pass();

      expect(server.requests()).toEqual([
        [`${clean.text}\n${errors.text}`, "fr"],
        [
          replaced(errors.text, errors.text.indexOf("hier"), 4, "avant-hier"),
          "fr",
        ],
      ]);
    });

    it("turns a pass in flight to null once the selection no longer stands", async () => {
      const { page, server, selection } = setup({
        text: DOCUMENT,
        spans: [SELECTED],
        respond: null,
      });

      const outcome = selection.pass();
      await settle();
      expect(
        edit(page, selection, {
          offset: 0,
          length: SELECTED.offset + 2,
          text: "",
        }),
      ).toBe(false);
      server.calls[0].answer({
        matches: [],
        detectedLanguage: null,
        confidence: null,
        failure: null,
      });

      expect(await outcome).toBeNull();
    });
  });

  describe("picture", () => {
    it("places the mistakes of the span at their offsets in the document, in its whole text", async () => {
      const { selection } = setup({ text: DOCUMENT, spans: [SELECTED] });

      await selection.pass();
      const picture = selection.picture();

      expect(picture.text).toBe(DOCUMENT);
      expect(placed(picture)).toEqual([
        ["cafe", DOCUMENT.indexOf("cafe")],
        ["manger", DOCUMENT.indexOf("manger")],
      ]);
      expect(picture.mistakes.map((mistake) => mistake.family)).toEqual([
        "misspelling",
        "other",
      ]);
    });

    it("places nothing before the first pass", () => {
      const { selection } = setup({ text: DOCUMENT, spans: [SELECTED] });

      expect(selection.picture()).toEqual({ text: DOCUMENT, mistakes: [] });
    });

    it("hands back the same object while nothing changed", async () => {
      const { selection } = setup({ text: DOCUMENT, spans: [SELECTED] });

      await selection.pass();

      expect(selection.picture()).toBe(selection.picture());
    });

    it("moves the mistakes with an edit before the span, in a new picture of the new text", async () => {
      const { page, selection } = setup({ text: DOCUMENT, spans: [SELECTED] });
      await selection.pass();
      const before = selection.picture();

      expect(
        edit(page, selection, { offset: 0, length: 0, text: "Bonjour. " }),
      ).toBe(true);
      const picture = selection.picture();

      expect(picture).not.toBe(before);
      expect(picture.text).toBe(page.text);
      expect(placed(picture)).toEqual(
        placed(before).map(([text, offset]) => [text, offset + 9]),
      );
      expect(selection.spans()).toEqual([
        { offset: SELECTED.offset + 9, length: SELECTED.length },
      ]);
    });

    it("keeps the mistakes where they are through an edit after the span, in the new text", async () => {
      const { page, selection } = setup({ text: DOCUMENT, spans: [SELECTED] });
      await selection.pass();
      const before = selection.picture();

      expect(
        edit(page, selection, {
          offset: DOCUMENT.length,
          length: 0,
          text: "Fin.",
        }),
      ).toBe(true);
      const picture = selection.picture();

      expect(picture.text).toBe(page.text);
      expect(placed(picture)).toEqual(placed(before));
      expect(selection.spans()).toEqual([SELECTED]);
    });
  });

  describe("moved", () => {
    it.each<[string, Change]>([
      [
        "cuts across its start",
        { offset: SELECTED.offset - 2, length: 4, text: "" },
      ],
      [
        "cuts across its end",
        { offset: SELECTED.offset + SELECTED.length - 1, length: 3, text: "x" },
      ],
      [
        "deletes all of it",
        { offset: SELECTED.offset, length: SELECTED.length, text: "" },
      ],
    ])(
      "drops the selection for an edit that %s: no mistake, no request, never again",
      async (_label, cut) => {
        const { page, server, selection } = setup({
          text: DOCUMENT,
          spans: [SELECTED],
        });
        await selection.pass();
        const asked = server.calls.length;

        expect(edit(page, selection, cut)).toBe(false);

        expect(selection.picture()).toEqual({ text: page.text, mistakes: [] });
        expect(await selection.pass()).toBeNull();
        expect(server.calls).toHaveLength(asked);
        // An edit that would have stood before still finds the selection gone.
        expect(edit(page, selection, { offset: 0, length: 0, text: "x" })).toBe(
          false,
        );
      },
    );

    it("answers false once disposed", () => {
      const { selection } = setup({ text: DOCUMENT, spans: [SELECTED] });

      selection.dispose();

      expect(selection.moved([])).toBe(false);
    });
  });

  describe("corrected", () => {
    const at = DOCUMENT.indexOf("cafe");
    // One of the server's own replacements, one character longer than the word.
    const replacement = { offset: at, length: "cafe".length, value: "cafés" };

    it("keeps the other mistakes of the paragraph in the picture until the next pass answers", async () => {
      const { page, server, selection } = setup({
        text: DOCUMENT,
        spans: [SELECTED],
      });
      await selection.pass();

      const before = page.text;
      edit(page, selection, {
        offset: at,
        length: replacement.length,
        text: replacement.value,
      });
      selection.corrected(before, replacement);

      expect(placed(selection.picture())).toEqual([
        ["manger", DOCUMENT.indexOf("manger") + 1],
      ]);

      server.answerWith(answering("fr-clean.json"));
      expect(await selection.pass()).toEqual(DONE);
      // The corrected paragraph is asked about again, and the answer wins over the guess.
      expect(server.calls.at(-1)?.text).toBe(
        replaced(errors.text, errors.text.indexOf("cafe"), 4, "cafés"),
      );
      expect(selection.picture().mistakes).toEqual([]);
    });

    it("keeps the other mistakes through a deletion at the very start of the span", async () => {
      const { page, selection } = setup({ text: DOCUMENT, spans: [SELECTED] });
      await selection.pass();

      const before = page.text;
      edit(page, selection, { offset: SELECTED.offset, length: 3, text: "" });
      selection.corrected(before, {
        offset: SELECTED.offset,
        length: 3,
        value: "",
      });

      expect(placed(selection.picture())).toEqual([
        ["cafe", DOCUMENT.indexOf("cafe") - 3],
        ["manger", DOCUMENT.indexOf("manger") - 3],
      ]);
    });

    it.each<[string, number, number, string]>([
      ["before the span", 0, "Avant".length, "Plus tôt"],
      ["ending exactly at its start", SELECTED.offset - 2, 2, ""],
      ["after the span", DOCUMENT.indexOf("Après"), "Après".length, "Ensuite"],
      ["starting exactly at its end", SELECTED.offset + SELECTED.length, 2, ""],
    ])(
      "leaves the mistakes of the span on their words for a correction %s",
      async (_label, offset, length, value) => {
        const { page, selection } = setup({
          text: DOCUMENT,
          spans: [SELECTED],
        });
        await selection.pass();
        const shift = offset < SELECTED.offset ? value.length - length : 0;

        const before = page.text;
        edit(page, selection, { offset, length, text: value });
        selection.corrected(before, { offset, length, value });

        expect(placed(selection.picture())).toEqual([
          ["cafe", DOCUMENT.indexOf("cafe") + shift],
          ["manger", DOCUMENT.indexOf("manger") + shift],
        ]);
      },
    );

    it("changes nothing for a correction outside the span", async () => {
      const { page, selection } = setup({ text: DOCUMENT, spans: [SELECTED] });
      await selection.pass();

      const before = page.text;
      edit(page, selection, { offset: 0, length: 5, text: "Plus tôt" });
      const picture = selection.picture();
      selection.corrected(before, { offset: 0, length: 5, value: "Plus tôt" });

      expect(selection.picture()).toBe(picture);
    });

    it.each<[string, unknown, unknown]>([
      ["a text that is no string", undefined, replacement],
      ["no replacement", DOCUMENT, null],
      [
        "an offset that is NaN",
        DOCUMENT,
        { ...replacement, offset: Number.NaN },
      ],
      ["a negative offset", DOCUMENT, { ...replacement, offset: -1 }],
      [
        "a length that is no integer",
        DOCUMENT,
        { ...replacement, length: 1.5 },
      ],
      ["a value that is no string", DOCUMENT, { ...replacement, value: 5 }],
    ])(
      "changes nothing, and never throws, for %s",
      async (_label, before, hostile) => {
        const { selection } = setup({ text: DOCUMENT, spans: [SELECTED] });
        await selection.pass();
        const picture = selection.picture();

        expect(() =>
          selection.corrected(
            untyped<string>(before),
            untyped<typeof replacement>(hostile),
          ),
        ).not.toThrow();
        expect(selection.picture()).toBe(picture);
      },
    );
  });

  describe("the language", () => {
    it("checks under the language forced on the file, from the first pass", async () => {
      const auto: Settings = { ...FRENCH, language: DETECT_LANGUAGE };
      const { server, selection } = setup({
        text: DOCUMENT,
        spans: [SELECTED],
        settings: auto,
        forced: "fr",
      });

      await selection.pass();

      expect(selection.languageInForce()).toBe("fr");
      expect(server.requests()).toEqual([[errors.text, "fr"]]);
    });

    it("checks under the configured language without a forced one", () => {
      const { selection } = setup({ text: DOCUMENT, spans: [SELECTED] });

      expect(selection.languageInForce()).toBe("fr");
    });

    it("leaves the language to the server when nothing names it", async () => {
      const auto: Settings = { ...FRENCH, language: DETECT_LANGUAGE };
      const { server, selection } = setup({
        text: DOCUMENT,
        spans: [SELECTED],
        settings: auto,
      });

      await selection.pass();

      expect(server.requests()).toEqual([[errors.text, DETECT_LANGUAGE]]);
    });

    it("asks again under a language forced later, and goes back to the configured one with null", async () => {
      const { server, selection } = setup({
        text: DOCUMENT,
        spans: [SELECTED],
      });
      await selection.pass();

      selection.forceLanguage("en-US");
      await selection.pass();
      expect(selection.languageInForce()).toBe("en-US");

      selection.forceLanguage(null);
      expect(selection.languageInForce()).toBe("fr");
      expect(server.requests().map(([, language]) => language)).toEqual([
        "fr",
        "en-US",
      ]);
    });
  });

  describe("dispose", () => {
    it("answers null to a pass and pictures no mistake", async () => {
      const { server, selection } = setup({
        text: DOCUMENT,
        spans: [SELECTED],
      });
      await selection.pass();

      selection.dispose();

      expect(await selection.pass()).toBeNull();
      expect(server.calls).toHaveLength(1);
      expect(selection.picture()).toEqual({ text: DOCUMENT, mistakes: [] });
    });
  });

  it.each<[string, unknown]>([
    ["no span at all", []],
    ["an empty span", [{ offset: SELECTED.offset, length: 0 }]],
    ["a negative offset", [{ offset: -1, length: 4 }]],
    ["an offset that is NaN", [{ offset: Number.NaN, length: 4 }]],
    ["a span that is null", [null]],
    ["spans that are no array", null],
    ["one span outside an array", SELECTED],
  ])("stands for nothing over %s, and never throws", async (_label, spans) => {
    const { server, selection } = setup({
      text: DOCUMENT,
      spans: untyped<Span[]>(spans),
    });

    expect(await selection.pass()).toBeNull();
    expect(server.calls).toEqual([]);
    expect(selection.picture().mistakes).toEqual([]);
    expect(selection.spans()).toEqual([]);
    expect(selection.moved([])).toBe(false);
  });
});

describe("several spans", () => {
  // Two zones of prose around code, which the writer selected with an extra cursor so that the code
  // between them stays home. No blank line parts the prose from the code in the document itself.
  const CODE = "```js\nconst cafe = manger();\n```";
  const MIXED = `${clean.text}\n${CODE}\n${errors.text}\n`;
  const CLEAN_ZONE = spanOf(MIXED, clean.text);
  const ERRORS_ZONE = {
    offset: MIXED.lastIndexOf(errors.text),
    length: errors.text.length,
  };
  // The same zone twice, so each holds mistakes of its own.
  const TWICE = `${errors.text}\n${CODE}\n${errors.text}\n`;
  const FIRST = spanOf(TWICE, errors.text);
  const SECOND = {
    offset: TWICE.lastIndexOf(errors.text),
    length: errors.text.length,
  };

  it("keeps the whole spans only, in the order of the text, overlaps merged, touching ones apart", () => {
    const { selection } = setup({
      text: "a".repeat(100),
      spans: untyped<Span[]>([
        { offset: 50, length: 10 },
        { offset: 0, length: 10 },
        { offset: 5, length: 10 },
        { offset: 52, length: 3 },
        { offset: 60, length: 5 },
        { offset: 20, length: 5 },
        { offset: 25, length: 5 },
        { offset: 40, length: 0 },
        { offset: -1, length: 2 },
        { offset: 1.5, length: 2 },
        null,
        "a span",
      ]),
    });

    expect(selection.spans()).toEqual([
      { offset: 0, length: 15 },
      { offset: 20, length: 5 },
      { offset: 25, length: 5 },
      { offset: 50, length: 10 },
      { offset: 60, length: 5 },
    ]);
  });

  it.each([
    ["in the order of the text", [CLEAN_ZONE, ERRORS_ZONE]],
    ["out of order", [ERRORS_ZONE, CLEAN_ZONE]],
  ])(
    "sends the zones in the order of the text when they come %s, and nothing between them",
    async (_label, spans) => {
      const { server, selection } = setup({ text: MIXED, spans });

      expect(await selection.pass()).toEqual(DONE);

      expect(server.requests()).toEqual([
        [`${clean.text}\n${errors.text}`, "fr"],
      ]);
      for (const call of server.calls) {
        expect(call.text).not.toContain("const");
        expect(call.text).not.toContain("```");
      }
    },
  );

  it("keeps the zones apart for the server: an edit in one asks again about that one alone", async () => {
    const { page, server, selection } = setup({
      text: MIXED,
      spans: [CLEAN_ZONE, ERRORS_ZONE],
    });
    await selection.pass();

    const at = MIXED.indexOf("hier");
    edit(page, selection, { offset: at, length: 4, text: "avant-hier" });
    await selection.pass();

    expect(server.requests().at(-1)).toEqual([
      replaced(errors.text, errors.text.indexOf("hier"), 4, "avant-hier"),
      "fr",
    ]);
  });

  it("drops a match the server lays across two zones", async () => {
    // From the last word of one zone over to the first word of the next one, in the request.
    const respond: Respond = (sent) => {
      const answer = answerOf("fr-errors.json", sent);
      const [first] = answer.matches;
      const across = { ...first, offset: clean.text.length - 6, length: 10 };
      return { ...answer, matches: [across, ...answer.matches] };
    };
    const { selection } = setup({
      text: MIXED,
      spans: [CLEAN_ZONE, ERRORS_ZONE],
      respond,
    });

    await selection.pass();

    expect(placed(selection.picture())).toEqual([
      ["cafe", MIXED.lastIndexOf("cafe")],
      ["manger", MIXED.lastIndexOf("manger")],
    ]);
  });

  it("hands back the same picture when an event moved no zone", async () => {
    const { selection } = setup({ text: TWICE, spans: [FIRST, SECOND] });
    await selection.pass();
    const before = selection.picture();

    expect(selection.moved([])).toBe(true);

    expect(selection.picture()).toBe(before);
  });

  it("places the mistakes of each zone at their offsets in the document, in the order of the text", async () => {
    const { selection } = setup({ text: TWICE, spans: [SECOND, FIRST] });

    await selection.pass();

    expect(placed(selection.picture())).toEqual([
      ["cafe", TWICE.indexOf("cafe")],
      ["manger", TWICE.indexOf("manger")],
      ["cafe", SECOND.offset + errors.text.indexOf("cafe")],
      ["manger", SECOND.offset + errors.text.indexOf("manger")],
    ]);
  });

  it("drops the zone an edit cuts across with its mistakes, keeps the others, and answers false for the last", async () => {
    const { page, selection } = setup({ text: TWICE, spans: [FIRST, SECOND] });
    await selection.pass();

    // Across the end of the first zone, into the code.
    expect(
      edit(page, selection, { offset: FIRST.length - 2, length: 4, text: "" }),
    ).toBe(true);
    const moved = { offset: SECOND.offset - 4, length: SECOND.length };

    expect(selection.spans()).toEqual([moved]);
    expect(placed(selection.picture())).toEqual([
      ["cafe", moved.offset + errors.text.indexOf("cafe")],
      ["manger", moved.offset + errors.text.indexOf("manger")],
    ]);

    expect(
      edit(page, selection, { offset: moved.offset - 1, length: 3, text: "" }),
    ).toBe(false);
    expect(selection.picture().mistakes).toEqual([]);
    expect(await selection.pass()).toBeNull();
  });

  it.each([
    [
      "in one call",
      (selection: SelectionCheck, changes: Change[]) =>
        selection.moved(changes),
    ],
    [
      "one at a time, as the add-on hands them",
      (selection: SelectionCheck, changes: Change[]) =>
        changes.every((change) => selection.moved([change])),
    ],
  ])(
    "keeps every zone through one edit replacing them all, each with its new length, heard %s",
    (_label, hear) => {
      const { selection } = setup({ text: TWICE, spans: [FIRST, SECOND] });
      // Typed over every selection at once: the changes of one edit, from the bottom up, all counted
      // in the text before it.
      const changes: Change[] = [
        { offset: SECOND.offset, length: SECOND.length, text: "Une phrase." },
        { offset: FIRST.offset, length: FIRST.length, text: "Un mot." },
      ];

      expect(hear(selection, changes)).toBe(true);

      expect(selection.spans()).toEqual([
        { offset: FIRST.offset, length: "Un mot.".length },
        {
          offset: SECOND.offset + "Un mot.".length - FIRST.length,
          length: "Une phrase.".length,
        },
      ]);
    },
  );

  it("learns the language once, from the text of every zone joined", async () => {
    const auto: Settings = { ...FRENCH, language: DETECT_LANGUAGE };
    const { page, server, selection } = setup({
      text: MIXED,
      spans: [CLEAN_ZONE, ERRORS_ZONE],
      settings: auto,
    });

    await selection.pass();
    expect(server.requests()).toEqual([
      [`${clean.text}\n${errors.text}`, DETECT_LANGUAGE],
    ]);
    expect(selection.languageInForce()).toBe("fr");

    edit(page, selection, { offset: CLEAN_ZONE.offset, length: 2, text: "Un" });
    await selection.pass();

    expect(server.requests().at(-1)).toEqual([
      replaced(clean.text, 0, 2, "Un"),
      "fr",
    ]);
  });

  describe("corrected", () => {
    it("keeps the other mistakes of the paragraph after a correction in the second zone, until the next pass answers", async () => {
      const { page, server, selection } = setup({
        text: TWICE,
        spans: [FIRST, SECOND],
      });
      await selection.pass();
      const at = SECOND.offset + errors.text.indexOf("cafe");

      const before = page.text;
      edit(page, selection, { offset: at, length: 4, text: "cafés" });
      selection.corrected(before, { offset: at, length: 4, value: "cafés" });

      expect(placed(selection.picture())).toEqual([
        ["cafe", TWICE.indexOf("cafe")],
        ["manger", TWICE.indexOf("manger")],
        ["manger", SECOND.offset + errors.text.indexOf("manger") + 1],
      ]);

      server.answerWith(answering("fr-clean.json"));
      expect(await selection.pass()).toEqual(DONE);
      // The corrected paragraph is asked about again, and the answer wins over the guess.
      expect(server.calls.at(-1)?.text).toBe(
        replaced(errors.text, errors.text.indexOf("cafe"), 4, "cafés"),
      );
      expect(placed(selection.picture())).toEqual([
        ["cafe", TWICE.indexOf("cafe")],
        ["manger", TWICE.indexOf("manger")],
      ]);
    });

    it("keeps the mistakes of every zone on their words after a correction in the first one", async () => {
      const { page, selection } = setup({
        text: TWICE,
        spans: [FIRST, SECOND],
      });
      await selection.pass();
      const at = TWICE.indexOf("cafe");

      const before = page.text;
      edit(page, selection, { offset: at, length: 4, text: "cafés" });
      selection.corrected(before, { offset: at, length: 4, value: "cafés" });

      expect(placed(selection.picture())).toEqual([
        ["manger", TWICE.indexOf("manger") + 1],
        ["cafe", SECOND.offset + errors.text.indexOf("cafe") + 1],
        ["manger", SECOND.offset + errors.text.indexOf("manger") + 1],
      ]);
    });

    it("changes nothing for a correction between two zones", async () => {
      const { page, selection } = setup({
        text: TWICE,
        spans: [FIRST, SECOND],
      });
      await selection.pass();
      const at = TWICE.indexOf("manger()");

      const before = page.text;
      edit(page, selection, { offset: at, length: 6, text: "boire" });
      const picture = selection.picture();
      selection.corrected(before, { offset: at, length: 6, value: "boire" });

      expect(selection.picture()).toBe(picture);
    });
  });
});

describe("listingOf", () => {
  const TEXT = `${errors.text}\n\n${errors.text}`;
  const second = TEXT.lastIndexOf(errors.text);

  /** A mistake as a picture holds one. */
  function mistakeAt(offset: number, covered: string, ruleId: string): Mistake {
    return untyped<Mistake>({
      offset,
      length: covered.length,
      message: "Message",
      replacements: [],
      ruleId,
      categoryId: "CATEGORY",
      categoryName: "Catégorie",
      issueType: "misspelling",
      family: "misspelling",
      text: covered,
    });
  }

  const CAFE = mistakeAt(
    errors.text.indexOf("cafe"),
    "cafe",
    "FR_SPELLING_RULE",
  );
  const MANGER = mistakeAt(
    errors.text.indexOf("manger"),
    "manger",
    "R_VAVOIR_VINF",
  );
  const SECOND_CAFE = mistakeAt(
    second + errors.text.indexOf("cafe"),
    "cafe",
    "FR_SPELLING_RULE",
  );
  const SECOND_MANGER = mistakeAt(
    second + errors.text.indexOf("manger"),
    "manger",
    "R_VAVOIR_VINF",
  );

  const picture = (...mistakes: Mistake[]): Picture => ({
    text: TEXT,
    mistakes,
  });

  it("hands back the file's picture itself without a selection, none of it leading", () => {
    const file = picture(CAFE, MANGER);

    const listing = listingOf(file, null);

    expect(listing.picture).toBe(file);
    expect(listing.selected).toBe(0);
  });

  it("puts the selection's mistakes first, in their order, then the file's", () => {
    const listing = listingOf(
      picture(CAFE, MANGER),
      picture(SECOND_CAFE, SECOND_MANGER),
    );

    expect(listing.picture.text).toBe(TEXT);
    expect(listing.picture.mistakes).toEqual([
      SECOND_CAFE,
      SECOND_MANGER,
      CAFE,
      MANGER,
    ]);
    expect(listing.selected).toBe(2);
  });

  it("leaves out a mistake of the file that the selection lists exactly", () => {
    const listing = listingOf(
      picture(CAFE, MANGER, SECOND_CAFE),
      picture(SECOND_CAFE),
    );

    expect(listing.picture.mistakes).toEqual([SECOND_CAFE, CAFE, MANGER]);
    expect(listing.selected).toBe(1);
  });

  it.each<[string, Mistake]>([
    ["another rule", { ...SECOND_CAFE, ruleId: "OTHER_RULE" }],
    ["another offset", { ...SECOND_CAFE, offset: SECOND_CAFE.offset + 1 }],
    ["another length", { ...SECOND_CAFE, length: SECOND_CAFE.length + 1 }],
  ])("keeps a mistake of the file that differs by %s", (_label, near) => {
    const listing = listingOf(picture(near), picture(SECOND_CAFE));

    expect(listing.picture.mistakes).toEqual([SECOND_CAFE, near]);
  });

  it("lists the selection alone for a file not checked on its own", () => {
    // The add-on hands an empty picture for a file without a check of its own, such as code.
    const listing = listingOf(
      { text: "", mistakes: [] },
      picture(SECOND_CAFE, SECOND_MANGER),
    );

    expect(listing.picture).toEqual(picture(SECOND_CAFE, SECOND_MANGER));
    expect(listing.selected).toBe(2);
  });

  it("lists the file's mistakes alone for a selection that found none", () => {
    const listing = listingOf(picture(CAFE, MANGER), picture());

    expect(listing.picture.mistakes).toEqual([CAFE, MANGER]);
    expect(listing.selected).toBe(0);
  });

  it("leaves out the file's mistakes when they count in another text than the selection's", () => {
    // Every offset of a picture counts in its text, and these would point at other words.
    const listing = listingOf(
      { text: `Bonjour. ${TEXT}`, mistakes: [CAFE] },
      picture(SECOND_CAFE),
    );

    expect(listing.picture).toEqual(picture(SECOND_CAFE));
  });

  it("keeps the very objects it was handed, which the view finds its rows by", () => {
    const listing = listingOf(picture(CAFE), picture(SECOND_CAFE));

    expect(listing.picture.mistakes[0]).toBe(SECOND_CAFE);
    expect(listing.picture.mistakes[1]).toBe(CAFE);
  });

  it("leaves both pictures alone", () => {
    const file: Picture = Object.freeze({
      text: TEXT,
      mistakes: Object.freeze([CAFE, SECOND_CAFE]),
    });
    const selection: Picture = Object.freeze({
      text: TEXT,
      mistakes: Object.freeze([SECOND_CAFE]),
    });

    expect(() => listingOf(file, selection)).not.toThrow();
    expect(file.mistakes).toEqual([CAFE, SECOND_CAFE]);
    expect(selection.mistakes).toEqual([SECOND_CAFE]);
  });
});
