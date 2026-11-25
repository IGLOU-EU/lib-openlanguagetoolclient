// SPDX-License-Identifier: LGPL-3.0-or-later
// Copyright (C) 2026 Adrien Kara

import { describe, expect, it } from "vitest";
import { untyped } from "../test/helpers.js";
import {
  type Choice,
  choiceFor,
  labelOf,
  MAX_REPLACEMENTS,
  MESSAGE_LIMIT,
  messageOf,
  NOTHING,
  offerOf,
  SPACE,
} from "./display.js";
import { FAMILIES, type Family } from "./families.js";
import { ELLIPSIS } from "./mistakes.js";

// What an add-on shows of a mistake, decided here so the add-on only puts it into words. A
// correction is shown as what it does, so a deletion or a space is never a line nobody can see. The
// explanation is read whole in the view and cut to fit a line of the menu, the choices are capped
// and never cut.

// The text a mistake covers in these tests, four characters.
const COVERED = "cafe";

// Every replacement worth showing, as a value really arrives. The empty one is a rule that deletes,
// a single space a rule that separates, the padded ones a rule that moves a space.
const EVERY_VALUE = [
  "café",
  "un café",
  " café ",
  "   café",
  "café\t",
  " ",
  "   ",
  "\t\u00a0",
  "",
];

// Every covered text one can arrive with, usable or not.
const EVERY_COVERED: unknown[] = [
  "cafe",
  "un cafe",
  " cafe ",
  "",
  "   ",
  undefined,
  null,
  42,
  {},
  ["cafe"],
];

// What no replacement can be read out of. The object the server sends is among them, because a raw
// one must read as nothing rather than as the words "[object Object]" written into the file.
const NOT_A_REPLACEMENT: [string, unknown][] = [
  ["nothing at all", undefined],
  ["null", null],
  ["zero", 0],
  ["a number", 42],
  ["NaN", Number.NaN],
  ["true", true],
  ["false", false],
  ["an object", {}],
  ["an empty array", []],
  ["an array holding a replacement", ["café"]],
  ["the replacement object the server sends", { value: "café" }],
  ["a String object", new String("café")],
];

// A covered text a deletion cannot be shown with: nothing of it can be seen.
const NOT_SEEN: [string, unknown][] = [
  ["nothing at all", undefined],
  ["null", null],
  ["an empty string", ""],
  ["one space", " "],
  ["spaces alone", "   "],
  ["a tab", "\t"],
  ["a no break space", "\u00a0"],
  ["a number", 42],
  ["true", true],
  ["an object", {}],
  ["an array holding the text", ["cafe"]],
  ["a String object", new String("cafe")],
];

// A replacement and what is shown for it. Only the whitespace at the two ends is marked: a
// suggestion of several words has ordinary spaces inside it, and boxing those would make it
// unreadable.
const SHOWN: [string, string, string][] = [
  ["an ordinary word", "café", "café"],
  ["a single letter", "à", "à"],
  ["a punctuation mark", ",", ","],
  ["several words", "un café", "un café"],
  ["two spaces inside", "un  café", "un  café"],
  ["a whole sentence", "Il a mangé une pomme", "Il a mangé une pomme"],
  ["one leading space", " café", `${SPACE}café`],
  ["one trailing space", "café ", `café${SPACE}`],
  ["one space at each end", " café ", `${SPACE}café${SPACE}`],
  ["three leading spaces", "   café", `${SPACE.repeat(3)}café`],
  ["two trailing spaces", "café  ", `café${SPACE.repeat(2)}`],
  [
    "two and three spaces",
    "  café   ",
    `${SPACE.repeat(2)}café${SPACE.repeat(3)}`,
  ],
  ["a leading tab", "\tcafé", `${SPACE}café`],
  ["a trailing no break space", "café\u00a0", `café${SPACE}`],
  ["a newline at each end", "\ncafé\n", `${SPACE}café${SPACE}`],
  [
    "mixed whitespace at both ends",
    "\t\u00a0 café \n",
    `${SPACE.repeat(3)}café${SPACE.repeat(2)}`,
  ],
  ["a narrow no break space before a colon", "\u202f:", `${SPACE}:`],
  ["words that keep their own space", " un café ", `${SPACE}un café${SPACE}`],
  ["one space alone", " ", SPACE],
  ["two spaces alone", "  ", SPACE.repeat(2)],
  ["four spaces alone", "    ", SPACE.repeat(4)],
  ["a tab alone", "\t", SPACE],
  ["a no break space alone", "\u00a0", SPACE],
  ["whitespace of mixed kinds alone", " \t\u00a0\n", SPACE.repeat(4)],
];

/** A choice that writes the very text it shows. */
const plain = (value: string): Choice => ({
  value,
  text: value,
  struck: false,
});

describe("the two signs", () => {
  it("are the open box and the empty set, one character each, and no letter", () => {
    // A look-alike would pass the eye and fail the reader: the point of both is that they are words
    // of no language, and that neither can be taken for the replacement itself.
    expect(SPACE.codePointAt(0)).toBe(0x2423);
    expect(NOTHING.codePointAt(0)).toBe(0x2205);
    expect(SPACE).toHaveLength(1);
    expect(NOTHING).toHaveLength(1);
    expect(SPACE.trim()).not.toBe("");
    expect(NOTHING.trim()).not.toBe("");
  });
});

describe("choiceFor", () => {
  it("is the value to write, the text to show, and whether it is struck", () => {
    expect(choiceFor("café", COVERED)).toEqual({
      value: "café",
      text: "café",
      struck: false,
    });
  });

  it.each(SHOWN)(
    "shows a replacement of %s with its ends marked",
    (_label, value, text) => {
      expect(choiceFor(value, COVERED)).toEqual({ value, text, struck: false });
    },
  );

  it("marks the two ends and never the inside", () => {
    // Every whitespace character boxed would turn a two word suggestion into something nobody can
    // read.
    expect(choiceFor("un café", COVERED)?.text).toBe("un café");
    expect(choiceFor(" un café ", COVERED)?.text).toBe(
      `${SPACE}un café${SPACE}`,
    );
    expect(choiceFor("un  café", COVERED)?.text).toBe("un  café");
  });

  it("shows a replacement of whitespace alone as that many boxes, not struck", () => {
    // A rule that asks for two spaces and one that asks for one are two suggestions, and the line
    // is all the writer has to tell them apart. Nothing is deleted, so nothing is struck.
    expect(choiceFor(" ", COVERED)).toEqual({
      value: " ",
      text: SPACE,
      struck: false,
    });
    expect(choiceFor("  ", COVERED)).toEqual({
      value: "  ",
      text: SPACE.repeat(2),
      struck: false,
    });
    expect(choiceFor("     ", COVERED)?.text).toHaveLength(5);
  });

  it("shows a deletion as the covered text, struck", () => {
    // Which says what will disappear without a word in any language, where the empty string is a
    // line nobody can see.
    expect(choiceFor("", COVERED)).toEqual({
      value: "",
      text: COVERED,
      struck: true,
    });
  });

  it("shows everything a deletion removes, inner spaces included", () => {
    expect(choiceFor("", "un cafe")?.text).toBe("un cafe");
    expect(choiceFor("", ",")?.text).toBe(",");
    expect(choiceFor("", "Il a manger")?.text).toBe("Il a manger");
  });

  it.each(NOT_SEEN)(
    "shows a deletion covering nothing usable (%s) as the empty set",
    (_label, covered) => {
      // There is still something to click, and it still says that clicking removes something.
      expect(choiceFor("", covered)).toEqual({
        value: "",
        text: NOTHING,
        struck: true,
      });
    },
  );

  it("reads the covered text for a deletion and for nothing else", () => {
    // A text taken from the covered words whatever the replacement would offer the mistake itself
    // as its correction.
    const elsewhere = "whatever the mistake covered";

    expect(choiceFor("café", elsewhere)?.text).toBe("café");
    expect(choiceFor(" ", elsewhere)?.text).toBe(SPACE);
    expect(choiceFor(" café ", elsewhere)?.text).toBe(`${SPACE}café${SPACE}`);
  });

  it("stands on its own with no covered text at all", () => {
    expect(choiceFor("café", undefined)).toEqual({
      value: "café",
      text: "café",
      struck: false,
    });
    expect(choiceFor(" ", undefined)).toEqual({
      value: " ",
      text: SPACE,
      struck: false,
    });
    expect(choiceFor("", undefined)).toEqual({
      value: "",
      text: NOTHING,
      struck: true,
    });
  });

  it.each(NOT_A_REPLACEMENT)(
    "gives nothing for a replacement that is no string (%s)",
    (_label, value) => {
      // Only a string can be written into the file, and nothing is what the callers skip.
      for (const covered of EVERY_COVERED) {
        expect(choiceFor(value, covered)).toBeNull();
      }
    },
  );

  it("carries a value, a text and a flag, and nothing else", () => {
    for (const value of EVERY_VALUE) {
      for (const covered of EVERY_COVERED) {
        const choice = choiceFor(value, covered);

        expect(Object.keys(choice ?? {}).sort(), JSON.stringify(value)).toEqual(
          ["struck", "text", "value"],
        );
        expect(typeof choice?.text).toBe("string");
        expect(typeof choice?.struck).toBe("boolean");
      }
    }
  });

  it("gives the value back exactly as the server sent it", () => {
    // It is what gets written. A value tidied up on the way would write the tidied one instead of
    // the suggestion.
    for (const value of EVERY_VALUE) {
      for (const covered of EVERY_COVERED) {
        expect(choiceFor(value, covered)?.value).toBe(value);
      }
    }
  });

  it("never shows a text that cannot be seen, which is the whole point", () => {
    for (const value of EVERY_VALUE) {
      for (const covered of EVERY_COVERED) {
        expect(
          choiceFor(value, covered)?.text.trim(),
          JSON.stringify(value),
        ).not.toBe("");
      }
    }
  });

  it("strikes a deletion and nothing else", () => {
    for (const value of EVERY_VALUE) {
      for (const covered of EVERY_COVERED) {
        expect(choiceFor(value, covered)?.struck, JSON.stringify(value)).toBe(
          value === "",
        );
      }
    }
  });

  it("never throws, whatever the pair", () => {
    const anything = [
      ...EVERY_VALUE,
      ...NOT_A_REPLACEMENT.map(([, value]) => value),
    ];

    for (const value of anything) {
      for (const covered of anything) {
        expect(() => choiceFor(value, covered), String(value)).not.toThrow();
      }
    }
  });

  it("leaves the replacements it was given alone", () => {
    // They belong to the mistake the picture holds, and the next look at the same word reads them
    // again.
    const replacements = ["", " ", " café "];
    const before = structuredClone(replacements);

    for (const value of replacements) choiceFor(value, COVERED);

    expect(replacements).toEqual(before);
  });
});

const MESSAGE = "Possible typo";

// A mistake as the picture holds one. Everything but the three fields an offer reads is there,
// because a function reading more than it needs is what this suite is here to catch.
function mistakeOf(
  message: unknown,
  replacements: unknown,
  text: unknown = COVERED,
) {
  return {
    offset: 9,
    length: 4,
    message,
    replacements,
    ruleId: "MORFOLOGIK_RULE_FR_FR",
    categoryId: "TYPOS",
    categoryName: "Faute de frappe possible",
    issueType: "misspelling",
    family: "misspelling",
    text,
  };
}

// An explanation of exactly that many characters. Real ones are French prose, accents and
// typographic apostrophe included, all of them one UTF-16 code unit each.
function proseOf(length: number): string {
  const prose =
    "Un participe passé est attendu après l’auxiliaire avoir, pas un infinitif. ";
  return prose.repeat(Math.ceil(length / prose.length)).slice(0, length);
}

/** Twenty ways to say the same thing, more than any offer shows. */
const MANY = Array.from({ length: 20 }, (_, rank) => `option ${rank}`);

// The mistake crosses the picture, the cache and the add-on's messages before it gets here, so a
// shape nobody meant to send is the ordinary case.
const EVERY_SHAPE: [string, unknown][] = [
  ["a message and two replacements", mistakeOf(MESSAGE, ["café", "cafés"])],
  ["a message and twenty replacements", mistakeOf(MESSAGE, MANY)],
  ["a message alone", mistakeOf(MESSAGE, [])],
  ["replacements alone", mistakeOf("", ["café", "cafés"])],
  ["a message longer than the line", mistakeOf(proseOf(200), ["café"])],
  ["a message of spaces", mistakeOf("   ", ["café"])],
  ["a replacement that is no string", mistakeOf(MESSAGE, [42, "café", null])],
  ["a replacement that deletes", mistakeOf(MESSAGE, [""])],
  [
    "a replacement that deletes, covering nothing",
    mistakeOf(MESSAGE, [""], ""),
  ],
  ["a replacement of one space", mistakeOf(MESSAGE, [" "])],
  ["a replacement padded with spaces", mistakeOf(MESSAGE, [" café "])],
  [
    "a mistake with no covered text",
    { message: MESSAGE, replacements: ["", "café"] },
  ],
  ["a message that is no string", { message: 42, replacements: ["café"] }],
  ["nothing at all", mistakeOf("", [])],
  ["an empty object", {}],
  ["undefined", undefined],
  ["null", null],
  ["a number", 3],
  ["a string", MESSAGE],
  ["an array", ["café"]],
  ["true", true],
];

// What no explanation can be read out of. Whitespace counts as nothing said, and an object counts as
// nothing rather than as the words "[object Object]".
const NOT_A_MESSAGE: [string, unknown][] = [
  ["empty", ""],
  ["missing", undefined],
  ["null", null],
  ["a number", 42],
  ["true", true],
  ["an object", {}],
  ["an array holding a message", [MESSAGE]],
  ["a String object", new String(MESSAGE)],
  ["one space", " "],
  ["spaces alone", "   "],
  ["a tab and a newline", "\t\n"],
  ["a no break space", " "],
];

describe("messageOf", () => {
  it("gives the server's message", () => {
    expect(messageOf(MESSAGE)).toBe(MESSAGE);
  });

  it.each([MESSAGE_LIMIT, MESSAGE_LIMIT + 1, 158, 500])(
    "gives a message of %i characters whole",
    (length) => {
      // The view is where the explanation is read in full, so only the menu cuts it.
      expect(messageOf(proseOf(length))).toBe(proseOf(length));
    },
  );

  it("gives the message exactly as it came, the spaces around it included", () => {
    // The trim decides whether anything was said, and changes nothing of what was.
    expect(messageOf("  Possible typo \n")).toBe("  Possible typo \n");
  });

  it.each(NOT_A_MESSAGE)(
    "gives nothing for a message that is %s",
    (_label, message) => {
      expect(messageOf(message)).toBeNull();
    },
  );

  it("gives a message exactly when offerOf gives an explanation", () => {
    // One rule for what a usable message is, so the view and the menu never disagree on whether a
    // mistake explains itself.
    const every = [
      MESSAGE,
      proseOf(200),
      "  x  ",
      ...NOT_A_MESSAGE.map(([, message]) => message),
    ];

    for (const message of every) {
      const explained = offerOf(mistakeOf(message, [])).explanation !== null;

      expect(messageOf(message) !== null, JSON.stringify(message)).toBe(
        explained,
      );
    }
  });
});

describe("offerOf", () => {
  it("caps the choices at five", () => {
    // The one test that spells the number out. A menu of twenty entries is unusable, and past a
    // handful the server is guessing anyway.
    expect(MAX_REPLACEMENTS).toBe(5);
  });

  it("explains the mistake, then offers what to put instead", () => {
    expect(offerOf(mistakeOf(MESSAGE, ["café", "cafés"]))).toEqual({
      explanation: MESSAGE,
      choices: [plain("café"), plain("cafés")],
    });
  });

  it("keeps the order the server ranked the replacements in", () => {
    // The best one comes first, and an offer that reordered them would bury it.
    const ordered = ["first", "second", "third", "fourth"];

    expect(offerOf(mistakeOf(MESSAGE, ordered)).choices).toEqual(
      ordered.map(plain),
    );
  });

  it("offers no more than MAX_REPLACEMENTS choices, the first ones", () => {
    expect(offerOf(mistakeOf(MESSAGE, MANY)).choices).toEqual(
      MANY.slice(0, MAX_REPLACEMENTS).map(plain),
    );
  });

  it("offers every replacement of a list shorter than the cap", () => {
    const three = ["café", "cafés", "cafetière"];

    expect(offerOf(mistakeOf(MESSAGE, three)).choices).toEqual(
      three.map(plain),
    );
  });

  it("fills the cap with the choices it keeps, not with the values it reads", () => {
    // A cap of five that showed three would hide two replacements the writer could have used, for
    // values that were never offerable in the first place.
    const read = [42, null, "un", "deux", "trois", "quatre", "cinq", "six"];

    expect(offerOf(mistakeOf(MESSAGE, read)).choices).toEqual(
      ["un", "deux", "trois", "quatre", "cinq"].map(plain),
    );
  });

  it("leaves out a replacement that is no string", () => {
    const mixed = [
      "café",
      42,
      "cafés",
      null,
      undefined,
      {},
      { value: "cafard" },
      "cafetière",
    ];

    expect(offerOf(mistakeOf(MESSAGE, mixed)).choices).toEqual(
      ["café", "cafés", "cafetière"].map(plain),
    );
  });

  it("counts a deletion and a space like any other choice", () => {
    // Only a value that cannot be written is skipped. A deletion is a suggestion like any other.
    const offer = offerOf(
      mistakeOf(MESSAGE, ["", " ", "café", "cafés", "cafetière", "caféine"]),
    );

    expect(offer.choices).toEqual([
      { value: "", text: COVERED, struck: true },
      { value: " ", text: SPACE, struck: false },
      plain("café"),
      plain("cafés"),
      plain("cafetière"),
    ]);
  });

  it("shows a deletion with the text this very mistake covers", () => {
    // Two mistakes must not show one another's words.
    expect(offerOf(mistakeOf(MESSAGE, [""], "manger")).choices).toEqual([
      { value: "", text: "manger", struck: true },
    ]);
  });

  it.each(NOT_SEEN)(
    "shows a deletion covering nothing usable (%s) as the empty set",
    (_label, covered) => {
      expect(
        offerOf({ ...mistakeOf(MESSAGE, [""]), text: covered }).choices,
      ).toEqual([{ value: "", text: NOTHING, struck: true }]);
    },
  );

  it("shows every choice as choiceFor shows it", () => {
    // The rule lives in one place, so the view and the menu of corrections cannot drift apart.
    for (const value of [
      "café",
      "",
      " ",
      "  ",
      " café ",
      "un café",
      "\tcafé ",
    ]) {
      const [choice] = offerOf(mistakeOf(MESSAGE, [value])).choices;

      expect(choice, JSON.stringify(value)).toEqual(choiceFor(value, COVERED));
    }
  });

  it.each([
    ["empty", []],
    ["missing", undefined],
    ["null", null],
    ["no array", "café"],
    ["an object", { 0: "café", length: 1 }],
    ["all unusable", [42, null, {}]],
  ])(
    "still explains a mistake whose replacements are %s",
    (_label, replacements) => {
      // Otherwise the menu of corrections on a marked word says nothing of the add-on, and the mark
      // looks like a bug.
      expect(offerOf(mistakeOf(MESSAGE, replacements))).toEqual({
        explanation: MESSAGE,
        choices: [],
      });
    },
  );

  it.each(NOT_A_MESSAGE)(
    "offers the choices alone for a message that is %s",
    (_label, message) => {
      // A title of nothing visible would be a line that takes a click and says nothing.
      expect(offerOf(mistakeOf(message, ["café"]))).toEqual({
        explanation: null,
        choices: [plain("café")],
      });
    },
  );

  it("keeps a message of exactly the limit whole", () => {
    const message = proseOf(MESSAGE_LIMIT);
    expect(message).toHaveLength(MESSAGE_LIMIT);

    expect(offerOf(mistakeOf(message, [])).explanation).toBe(message);
  });

  it("cuts a message one character past the limit to the limit, ellipsis included", () => {
    // The ellipsis is counted in the limit, so the title is never longer than the one chosen.
    const message = proseOf(MESSAGE_LIMIT + 1);

    expect(offerOf(mistakeOf(message, [])).explanation).toBe(
      message.slice(0, MESSAGE_LIMIT - 1) + ELLIPSIS,
    );
  });

  it.each([MESSAGE_LIMIT + 1, MESSAGE_LIMIT + 2, 158, 500])(
    "cuts a message of %i characters to the limit",
    (length) => {
      const explanation =
        offerOf(mistakeOf(proseOf(length), [])).explanation ?? "";

      expect(explanation).toHaveLength(MESSAGE_LIMIT);
      expect(explanation.slice(0, -1)).toBe(
        proseOf(length).slice(0, MESSAGE_LIMIT - 1),
      );
      expect(explanation.endsWith(ELLIPSIS)).toBe(true);
    },
  );

  it.each([1, 40, MESSAGE_LIMIT - 1, MESSAGE_LIMIT])(
    "keeps a message of %i characters as it is",
    (length) => {
      expect(offerOf(mistakeOf(proseOf(length), [])).explanation).toBe(
        proseOf(length),
      );
    },
  );

  it("marks a cut once, with the mark the extracts of the view are cut with", () => {
    // One character where three dots would cost three, and one mark for the whole library.
    const explanation = offerOf(mistakeOf(proseOf(500), [])).explanation ?? "";

    expect([...explanation].filter((glyph) => glyph === ELLIPSIS)).toHaveLength(
      1,
    );
    expect(explanation.endsWith("...")).toBe(false);
  });

  it("counts the limit in characters as a reader counts them", () => {
    // An emoji is two UTF-16 code units and one character on screen, and a title cut for the units
    // would lose words that fit.
    const message = `${"x".repeat(MESSAGE_LIMIT - 1)}👍`;
    expect(message).toHaveLength(MESSAGE_LIMIT + 1);

    expect(offerOf(mistakeOf(message, [])).explanation).toBe(message);
  });

  it("never cuts an emoji in half", () => {
    // Half of a surrogate pair is no character at all, and draws as a replacement glyph.
    const message = `${"x".repeat(MESSAGE_LIMIT - 2)}👍👍👍`;

    expect(offerOf(mistakeOf(message, [])).explanation).toBe(
      `${"x".repeat(MESSAGE_LIMIT - 2)}👍${ELLIPSIS}`,
    );
  });

  it("cuts nothing of a choice", () => {
    // A choice is written into the file, so a cut one would write a truncated word.
    const long = "x".repeat(200);

    expect(offerOf(mistakeOf(proseOf(200), [long])).choices).toEqual([
      plain(long),
    ]);
  });

  it.each([
    ["null", null],
    ["undefined", undefined],
    ["a number", 3],
    ["a string", MESSAGE],
    ["an array", ["café"]],
    ["an empty array", []],
    ["an empty object", {}],
    ["true", true],
  ])("offers nothing for a mistake that is %s", (_label, mistake) => {
    // An entry of the menu that threw would take the whole menu with it.
    expect(offerOf(untyped(mistake))).toEqual({
      explanation: null,
      choices: [],
    });
  });

  it.each(EVERY_SHAPE)(
    "offers a visible explanation at most and the first choices (%s)",
    (_label, mistake) => {
      const offer = offerOf(untyped(mistake));
      const { replacements, text } = untyped<{
        replacements?: unknown;
        text?: unknown;
      }>(mistake ?? {});
      const offerable = (Array.isArray(replacements) ? replacements : [])
        .map((value: unknown) => choiceFor(value, text))
        .filter((choice): choice is Choice => choice !== null);

      expect(offer.choices).toEqual(offerable.slice(0, MAX_REPLACEMENTS));
      for (const choice of offer.choices)
        expect(choice.text.trim()).not.toBe("");
      if (offer.explanation === null) return;
      expect([...offer.explanation].length).toBeLessThanOrEqual(MESSAGE_LIMIT);
      expect(offer.explanation.trim()).not.toBe("");
    },
  );

  it("leaves the mistake it was given alone", () => {
    // The picture keeps it, and the next look at the same word reads it again.
    const mistake = mistakeOf(proseOf(200), ["café", 42, "", "cafés"]);
    const before = structuredClone(mistake);

    offerOf(mistake);

    expect(mistake).toEqual(before);
  });
});

// Category names as the server really sends them: the ones in the captures and more the same server
// answers for French. Prose in the language of the check, sometimes several words, accents and
// typographic apostrophe included.
const CATEGORY_NAMES = [
  "Faute de frappe possible",
  "Confusion d’homonymes et paronymes",
  "Concordances",
  "Majuscules",
  "Pléonasmes",
  "Possible Typo",
  "Miscellaneous",
];

// What no category name can be read out of. Whitespace counts as nothing said: a label of three
// spaces is an empty label that took the room of a word.
const NOT_A_CATEGORY_NAME: [string, unknown][] = [
  ["nothing at all", undefined],
  ["null", null],
  ["an empty string", ""],
  ["one space", " "],
  ["spaces alone", "   "],
  ["a tab", "\t"],
  ["a newline", "\n"],
  ["a no break space", "\u00a0"],
  ["a number", 42],
  ["zero", 0],
  ["true", true],
  ["false", false],
  ["an object", {}],
  ["an array", ["Concordances"]],
  ["the category instead of its name", { name: "Concordances" }],
  ["a String object", new String("Concordances")],
];

// French on purpose: the library holds no word of its own and reads the ones it is handed, which
// the add-on takes from its localisation.
const WORDS: Readonly<Record<Family, string>> = {
  misspelling: "Orthographe",
  grammar: "Grammaire",
  typographical: "Typographie",
  style: "Style",
  other: "Autre",
};

describe("labelOf", () => {
  it.each(CATEGORY_NAMES)(
    "reads the name the server gave the category: %s",
    (name) => {
      // It is in the language of the text and finer than five families, so it says more than the
      // word of the family in every way.
      for (const family of FAMILIES) {
        expect(labelOf(name, family, WORDS), family).toBe(name);
      }
    },
  );

  it("puts the name in the place of the word of the family, not beside it", () => {
    // A label carrying both would say the same thing twice in two languages.
    const label = labelOf("Faute de frappe possible", "misspelling", WORDS);

    expect(label).toBe("Faute de frappe possible");
    expect(label).not.toContain(WORDS.misspelling);
  });

  it("lets the name win even when it names something other than the family", () => {
    // The server groups its rules its own way, and the families fold issue types, not categories.
    // A name that only won where the two agreed would hardly ever be read.
    expect(labelOf("Concordances", "misspelling", WORDS)).toBe("Concordances");
    expect(labelOf("Majuscules", "style", WORDS)).toBe("Majuscules");
    expect(labelOf("Pléonasmes", "other", WORDS)).toBe("Pléonasmes");
  });

  it.each(NOT_A_CATEGORY_NAME)(
    "falls back on the word of the family for a name that is unusable (%s)",
    (_label, name) => {
      for (const family of FAMILIES) {
        expect(labelOf(name, family, WORDS), family).toBe(WORDS[family]);
      }
    },
  );

  it("trims a name surrounded by spaces, and keeps it", () => {
    // The trim decides whether anything was said, and something was said here.
    expect(labelOf("  Concordances \n", "grammar", WORDS)).toBe("Concordances");
  });

  it("reads the word of the family from the words it is handed", () => {
    // The words are the localisation's, so a copy kept here would be one language for everybody.
    const english: Record<Family, string> = {
      misspelling: "Spelling",
      grammar: "Grammar",
      typographical: "Typography",
      style: "Style",
      other: "Other",
    };

    for (const family of FAMILIES) {
      expect(labelOf(undefined, family, english), family).toBe(english[family]);
      expect(labelOf(undefined, family, WORDS), family).toBe(WORDS[family]);
    }
  });
});
