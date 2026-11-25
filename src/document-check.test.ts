// SPDX-License-Identifier: LGPL-3.0-or-later
// Copyright (C) 2026 Adrien Kara

import { describe, expect, it } from "vitest";
import {
  answering,
  answerOf,
  loadAnswer,
  type Respond,
  recorder,
  refusal,
  settle,
  untyped,
} from "../test/helpers.js";
import { type Reading, readingOf, SEPARATOR } from "./blocks.js";
import {
  CHUNK_LIMIT,
  type Check,
  createDocumentCheck,
  type DocumentCheck,
  type PassOutcome,
  stillCovers,
} from "./document-check.js";
import type { Syntax } from "./prose.js";
import { DEFAULTS, DETECT_LANGUAGE, type Settings } from "./settings.js";

// A document's check decides what leaves for the server, one request after the other, which
// language each request carries, and what of the answers survives the text moving on. The server
// is a recorder: it keeps every request, and answers at once or only when the test says so, which
// is how "one request at a time" is proved rather than assumed. Its languages and confidences are
// those of real captures, so the rule on learning a language holds against what a server says.

const SERVER = "https://lt.example/v2";
const DONE: PassOutcome = { state: "done", failure: null };

const errors = loadAnswer("fr-errors.json");
const clean = loadAnswer("fr-clean.json");
const english = loadAnswer("fr-forced-on-english.json");

/** The settings as read for one document, the server set, overridden case by case. */
function settingsWith(overrides: Partial<Settings> = {}): Settings {
  return { ...DEFAULTS, url: SERVER, ...overrides };
}

/** A configured language: the check never has to learn one. */
const FRENCH = settingsWith({ language: "fr" });

interface Setup {
  text: string;
  settings?: Settings;
  syntax?: Syntax;
  forced?: string | null;
  respond?: Respond;
}

/** A text as an add-on reads it in markdown, the syntax of every check here unless one is named. */
function markdown(text: string): Reading {
  return readingOf(text, "markdown");
}

/** A check over a page whose text the test edits, as a writer would between two reads. */
function setup({
  text,
  settings = settingsWith(),
  syntax = "markdown",
  forced,
  respond,
}: Setup) {
  const page = { text };
  const server = recorder(respond);
  const doc = createDocumentCheck({
    settings,
    check: server.check,
    read: () => readingOf(page.text, syntax),
    forced,
  });
  return { page, server, doc };
}

/** A check under French configured, its server answering as it did for the capture with mistakes. */
function french(text: string) {
  return setup({
    text,
    settings: FRENCH,
    respond: answering("fr-errors.json"),
  });
}

/** Paragraphs of `size` characters, each a letter of its own repeated, so no two are equal. */
function paragraphs(count: number, size: number): string[] {
  return Array.from({ length: count }, (_, index) =>
    String.fromCharCode(97 + index).repeat(size),
  );
}

// Two paragraphs of this size fill one request, and a third one starts the next.
const PAIRED = Math.floor((CHUNK_LIMIT - SEPARATOR.length) / 2);
// A paragraph of this size leaves no room in its request for another one.
const ALONE = Math.floor(CHUNK_LIMIT / 2) + 1;

/** The text once the span at `at` was replaced by `value`, as a correction writes it. */
function replaced(
  before: string,
  at: number,
  length: number,
  value: string,
): string {
  return `${before.slice(0, at)}${value}${before.slice(at + length)}`;
}

describe("pass", () => {
  it.each([
    ["an empty file", ""],
    ["blank lines", "\n\n   \n"],
    ["code alone", "```\nconst a = 1\n```\n"],
  ])(
    "sends nothing for a document without prose (%s), and is done",
    async (_label, text) => {
      const { server, doc } = setup({
        text,
        respond: answering("fr-errors.json"),
      });

      expect(await doc.pass()).toEqual(DONE);
      expect(server.calls).toEqual([]);
    },
  );

  it("sends the whole text while learning, cut at the limit, in order, one request at a time", async () => {
    const [a, b, c] = paragraphs(3, PAIRED);
    const variants = ["fr-BE", "en-GB"];
    const { server, doc } = setup({
      text: `${a}\n\n${b}\n\n${c}\n`,
      settings: settingsWith({ preferredVariants: variants }),
    });

    const outcome = doc.pass();
    await settle();

    // The second request waits for the first answer: a pasted page sent all at once had the server
    // refuse most of it as too many parallel requests.
    expect(server.requests()).toEqual([[`${a}\n${b}`, DETECT_LANGUAGE]]);

    // Too unsure to name the language, so the next request still asks for the detection.
    server.calls[0].answer(answerOf("fr-clean.json", server.calls[0].text));
    await settle();

    expect(server.requests()).toEqual([
      [`${a}\n${b}`, DETECT_LANGUAGE],
      [c, DETECT_LANGUAGE],
    ]);

    server.calls[1].answer(answerOf("fr-clean.json", server.calls[1].text));

    expect(await outcome).toEqual(DONE);
    for (const call of server.calls) {
      expect(call.text.length).toBeLessThanOrEqual(CHUNK_LIMIT);
      expect(call.config.preferredVariants).toEqual(variants);
    }
  });

  it("sends a repeated paragraph as often as it is written while learning", async () => {
    // The detection reads the text as it stands, repeats included.
    const { server, doc } = setup({
      text: `${errors.text}\n\n${errors.text}`,
      respond: answering("fr-clean.json"),
    });

    await doc.pass();

    expect(server.requests()).toEqual([
      [`${errors.text}\n${errors.text}`, DETECT_LANGUAGE],
    ]);
  });

  it.each([
    ["as captured", (sent: string) => answerOf("fr-errors.json", sent)],
    [
      "at exactly 0.9",
      (sent: string) => ({
        ...answerOf("fr-errors.json", sent),
        confidence: 0.9,
      }),
    ],
  ])(
    "learns the language from a confident answer (%s)",
    async (_label, respond) => {
      const { doc } = setup({ text: errors.text, respond });

      await doc.pass();

      expect(doc.languageInForce()).toBe("fr");
    },
  );

  it("imposes the learned language on the next request of the same pass, then on later passes", async () => {
    const [a, b, c] = paragraphs(3, PAIRED);
    const { page, server, doc } = setup({
      text: `${a}\n\n${b}\n\n${c}`,
      respond: answering("fr-errors.json"),
    });

    await doc.pass();
    page.text = `${a}\n\n${b}\n\n${c}\n\n${errors.text}`;
    await doc.pass();

    // A lone paragraph is too short for the server to name its language, so it is only sent alone
    // once the language is known.
    expect(server.requests()).toEqual([
      [`${a}\n${b}`, DETECT_LANGUAGE],
      [c, "fr"],
      [errors.text, "fr"],
    ]);
  });

  it.each([
    [
      "below 0.9, as captured on a short paragraph",
      (sent: string) => answerOf("fr-clean.json", sent),
    ],
    [
      "without a confidence",
      (sent: string) => ({
        ...answerOf("fr-errors.json", sent),
        confidence: null,
      }),
    ],
    [
      "without a language",
      (sent: string) => ({
        ...answerOf("fr-errors.json", sent),
        detectedLanguage: null,
      }),
    ],
    [
      "with an empty language",
      (sent: string) => ({
        ...answerOf("fr-errors.json", sent),
        detectedLanguage: "",
      }),
    ],
  ])(
    "learns nothing from an answer %s, and sends the whole text again",
    async (_label, respond) => {
      const { server, doc } = setup({ text: clean.text, respond });

      await doc.pass();
      await doc.pass();

      expect(doc.languageInForce()).toBeNull();
      expect(server.requests()).toEqual([
        [clean.text, DETECT_LANGUAGE],
        [clean.text, DETECT_LANGUAGE],
      ]);
    },
  );

  it("learns nothing from the answer to a request that imposed a language", async () => {
    const { server, doc } = setup({ text: english.text, forced: "fr" });

    const outcome = doc.pass();
    await settle();
    // The writer hands the language back to the detection while the request is out.
    doc.forceLanguage(null);
    // Under French imposed, the server announces English at 0.99: it names what it detected, not
    // what it checked the text as, and that request asked for no detection.
    server.calls[0].answer(
      answerOf("fr-forced-on-english.json", server.calls[0].text),
    );
    await outcome;

    expect(server.requests()).toEqual([[english.text, "fr"]]);
    expect(doc.languageInForce()).toBeNull();
  });

  it("never learns over a configured language", async () => {
    const { doc } = setup({
      text: errors.text,
      settings: settingsWith({ language: "en-US" }),
      respond: answering("fr-errors.json"),
    });

    await doc.pass();

    expect(doc.languageInForce()).toBe("en-US");
  });

  it("sends only the missing paragraphs from the first pass under a configured language", async () => {
    const { server, doc } = french(
      `${errors.text}\n\n${clean.text}\n\n${errors.text}`,
    );

    expect(await doc.pass()).toEqual(DONE);
    expect(server.requests()).toEqual([
      [`${errors.text}\n${clean.text}`, "fr"],
    ]);
  });

  it("files a clean paragraph as clean, and asks nothing about it again", async () => {
    const { server, doc } = setup({
      text: clean.text,
      settings: FRENCH,
      respond: answering("fr-clean.json"),
    });

    expect(await doc.pass()).toEqual(DONE);
    expect(await doc.pass()).toEqual(DONE);
    expect(server.calls).toHaveLength(1);
  });

  it("files nothing of a refused request, goes on with the others, reports the first refusal", async () => {
    const [a, b, c] = paragraphs(3, ALONE);
    const { server, doc } = setup({
      text: `${a}\n\n${b}\n\n${c}`,
      settings: FRENCH,
      respond: (sent) => {
        if (sent === a) return refusal("auth", "HTTP 403");
        if (sent === c) return refusal("quota", "HTTP 429");
        return answerOf("fr-clean.json", sent);
      },
    });

    expect(await doc.pass()).toEqual({
      state: "failed",
      failure: { kind: "auth", detail: "HTTP 403" },
    });
    expect(server.calls.map((call) => call.text)).toEqual([a, b, c]);

    server.answerWith(answering("fr-clean.json"));

    expect(await doc.pass()).toEqual(DONE);
    // Only what was refused is asked again.
    expect(server.calls.slice(3).map((call) => call.text)).toEqual([a, c]);
  });

  it.each([
    ["an error", new Error("socket hang up"), "Error: socket hang up"],
    ["a string", "gone", "gone"],
    ["undefined", undefined, "undefined"],
  ])(
    "reports a check rejecting with %s as an unreachable server",
    async (_label, reason, detail) => {
      const { server, doc } = setup({ text: clean.text, settings: FRENCH });

      const outcome = doc.pass();
      await settle();
      server.calls[0].refuse(reason);

      // The add-on never blocks writing, so nothing a check does may escape a pass.
      expect(await outcome).toEqual({
        state: "failed",
        failure: { kind: "unreachable", detail },
      });
    },
  );

  it("reports a check that throws instead of returning a promise as an unreachable server", async () => {
    const throwing: Check = () => {
      throw new Error("not a function");
    };
    const doc = createDocumentCheck({
      settings: FRENCH,
      check: throwing,
      read: () => markdown(clean.text),
    });

    expect(await doc.pass()).toEqual({
      state: "failed",
      failure: { kind: "unreachable", detail: "Error: not a function" },
    });
  });

  it("prunes against the text as it stands once the pass ends, and owes what changed meanwhile", async () => {
    const { page, server, doc } = setup({
      text: `${errors.text}\n\n${clean.text}`,
      settings: FRENCH,
    });

    const outcome = doc.pass();
    await settle();
    page.text = `${errors.text}\n\nLe chien dort.`;
    server.calls[0].answer(answerOf("fr-errors.json", server.calls[0].text));

    expect(await outcome).toEqual({ state: "owed", failure: null });

    // The answer for the paragraph gone since was dropped with it, the new one is still owed.
    page.text = `${errors.text}\n\n${clean.text}\n\nLe chien dort.`;
    server.answerWith(answering("fr-clean.json"));
    await doc.pass();

    expect(server.calls.map((call) => call.text)).toEqual([
      `${errors.text}\n${clean.text}`,
      `${clean.text}\nLe chien dort.`,
    ]);
  });

  it("answers null to a pass asked for while another is in flight, without asking the server", async () => {
    const { server, doc } = setup({ text: clean.text, settings: FRENCH });

    const first = doc.pass();
    await settle();

    // A pass ends by pruning against the blocks it saw, so an older one finishing last would drop
    // what the newer one had just filed.
    expect(await doc.pass()).toBeNull();
    expect(server.calls).toHaveLength(1);

    server.calls[0].answer(answerOf("fr-clean.json", server.calls[0].text));

    expect(await first).toEqual(DONE);
    // Once the pass in flight is over, the next one runs.
    expect(await doc.pass()).toEqual(DONE);
  });

  it("hands the server the address, the mother tongue and the picky mode as configured", async () => {
    const settings = settingsWith({
      url: "https://lt.example:8081/v2",
      language: "fr",
      motherTongue: "de-DE",
      picky: true,
    });
    const { server, doc } = setup({
      text: clean.text,
      settings,
      respond: answering("fr-clean.json"),
    });

    await doc.pass();

    expect(server.calls[0].config).toEqual({
      url: "https://lt.example:8081/v2",
      language: "fr",
      motherTongue: "de-DE",
      preferredVariants: [],
      picky: true,
    });
  });
});

describe("forceLanguage", () => {
  it("throws the cache away at the next pass, and sends everything under the code", async () => {
    const { server, doc } = french(`${errors.text}\n\n${clean.text}`);

    await doc.pass();
    doc.forceLanguage("en-US");
    await doc.pass();

    expect(doc.forcedLanguage()).toBe("en-US");
    expect(server.requests()).toEqual([
      [`${errors.text}\n${clean.text}`, "fr"],
      [`${errors.text}\n${clean.text}`, "en-US"],
    ]);
  });

  it("hands the language back to the detection with null, and forgets the learned one", async () => {
    const { server, doc } = setup({
      text: errors.text,
      respond: answering("fr-errors.json"),
    });

    await doc.pass();
    expect(doc.languageInForce()).toBe("fr");

    // A detection asked for again has to be free to name another language.
    doc.forceLanguage(null);

    expect(doc.languageInForce()).toBeNull();

    await doc.pass();

    expect(server.requests()).toEqual([
      [errors.text, DETECT_LANGUAGE],
      [errors.text, DETECT_LANGUAGE],
    ]);
  });

  it("keeps nothing past the next pass of what a pass in flight filed", async () => {
    const { server, doc } = setup({ text: errors.text, settings: FRENCH });

    const first = doc.pass();
    await settle();
    doc.forceLanguage("en-US");
    server.calls[0].answer(answerOf("fr-errors.json", server.calls[0].text));

    // Nothing it filed will outlast the next pass, so the text is still owed one.
    expect(await first).toEqual({ state: "owed", failure: null });

    // Those answers were given under French, and taken for English ones they would mark French
    // spelling in an English text.
    server.answerWith(answering("fr-clean.json"));
    await doc.pass();

    expect(server.requests()).toEqual([
      [errors.text, "fr"],
      [errors.text, "en-US"],
    ]);
    expect(doc.picture().mistakes).toEqual([]);
  });

  it.each([
    ["an empty code", ""],
    ["a blank code", "   "],
    ["the detection's own word", DETECT_LANGUAGE],
    ["undefined", undefined],
    ["a number", 42],
  ])("takes %s for the detection", async (_label, code) => {
    const { server, doc } = setup({
      text: errors.text,
      forced: "en-US",
      respond: answering("fr-clean.json"),
    });

    doc.forceLanguage(untyped(code));
    await doc.pass();

    expect(doc.forcedLanguage()).toBeNull();
    expect(server.requests()).toEqual([[errors.text, DETECT_LANGUAGE]]);
  });

  it("trims the code it is given", () => {
    const { doc } = setup({ text: errors.text });

    doc.forceLanguage(" de-DE ");

    expect(doc.forcedLanguage()).toBe("de-DE");
  });

  it("keeps a language carried over from a previous check, from the first pass", async () => {
    const { server, doc } = setup({
      text: `${errors.text}\n\n${errors.text}`,
      forced: "de-DE",
      respond: answering("fr-clean.json"),
    });

    await doc.pass();

    expect(doc.forcedLanguage()).toBe("de-DE");
    expect(server.requests()).toEqual([[errors.text, "de-DE"]]);
  });

  it.each([
    ["null", null],
    ["undefined", undefined],
    ["an empty code", ""],
    ["the detection's own word", DETECT_LANGUAGE],
  ])("carries nothing over from %s", (_label, forced) => {
    const { doc } = setup({ text: errors.text, forced });

    expect(doc.forcedLanguage()).toBeNull();
  });
});

describe("languageInForce", () => {
  it("answers null while nothing names the language", () => {
    expect(setup({ text: errors.text }).doc.languageInForce()).toBeNull();
  });

  it("answers the configured language, which is no forced one", () => {
    const { doc } = setup({ text: errors.text, settings: FRENCH });

    expect(doc.languageInForce()).toBe("fr");
    expect(doc.forcedLanguage()).toBeNull();
  });

  it("puts the forced language before the configured one", () => {
    const { doc } = setup({
      text: errors.text,
      settings: FRENCH,
      forced: "en-US",
    });

    expect(doc.languageInForce()).toBe("en-US");
  });

  it("answers the learned language, and puts the forced one before it", async () => {
    const { doc } = setup({
      text: errors.text,
      respond: answering("fr-errors.json"),
    });

    await doc.pass();
    expect(doc.languageInForce()).toBe("fr");

    doc.forceLanguage("en-US");
    expect(doc.languageInForce()).toBe("en-US");
  });
});

describe("dispose", () => {
  it("turns a pass in flight to null, and sends nothing more of it", async () => {
    const [a, b] = paragraphs(2, ALONE);
    const { server, doc } = setup({ text: `${a}\n\n${b}`, settings: FRENCH });

    const outcome = doc.pass();
    await settle();
    doc.dispose();
    server.calls[0].answer(answerOf("fr-clean.json", server.calls[0].text));

    expect(await outcome).toBeNull();
    expect(server.calls).toHaveLength(1);
  });

  it("answers null to every later pass, without asking the server", async () => {
    const { server, doc } = french(errors.text);

    doc.dispose();

    expect(await doc.pass()).toBeNull();
    expect(await doc.pass()).toBeNull();
    expect(server.calls).toEqual([]);
  });

  it("pictures no mistake", async () => {
    const { page, doc } = french(errors.text);

    await doc.pass();
    doc.dispose();

    expect(doc.picture()).toEqual({ text: page.text, mistakes: [] });
  });
});

describe("picture", () => {
  it("places the mistakes on their words, with their family and the text they cover", async () => {
    const text = `# Titre\n\n${errors.text}\n`;
    const { doc } = french(text);

    await doc.pass();
    const picture = doc.picture();

    expect(picture.text).toBe(text);
    // "uncategorized" is no issue type the families know.
    expect(
      picture.mistakes.map((mistake) => [mistake.text, mistake.family]),
    ).toEqual([
      ["cafe", "misspelling"],
      ["manger", "other"],
    ]);
    const [first] = answerOf("fr-errors.json", errors.text).matches;
    expect(picture.mistakes[0]).toEqual({
      ...first,
      offset: text.indexOf("cafe"),
      family: "misspelling",
      text: "cafe",
    });
  });

  it("places nothing before the first pass", () => {
    const { doc } = setup({ text: errors.text });

    expect(doc.picture()).toEqual({ text: errors.text, mistakes: [] });
  });

  it("hands back the same object while neither the text nor the state changed", async () => {
    const { doc } = french(errors.text);

    await doc.pass();

    expect(doc.picture()).toBe(doc.picture());
  });

  it.each([
    ["a pass", async (doc: DocumentCheck) => void (await doc.pass())],
    [
      "a correction",
      // A replacement equal to what it covers leaves the text as it was, so only the state can
      // tell the two pictures apart.
      async (doc: DocumentCheck) =>
        doc.corrected(markdown(errors.text), {
          offset: errors.text.indexOf("cafe"),
          length: 4,
          value: "cafe",
        }),
    ],
    [
      "a forced language",
      async (doc: DocumentCheck) => doc.forceLanguage("en-US"),
    ],
  ])("hands back a new picture after %s", async (_label, change) => {
    const { doc } = french(errors.text);
    await doc.pass();
    const before = doc.picture();

    await change(doc);

    expect(doc.picture()).not.toBe(before);
  });

  it("follows the text: an edit gives a picture of the new text", async () => {
    const { page, doc } = french(errors.text);
    await doc.pass();
    const before = doc.picture();

    page.text = `Bonjour.\n\n${errors.text}`;
    const picture = doc.picture();

    expect(picture).not.toBe(before);
    expect(picture.text).toBe(page.text);
    expect(picture.mistakes.map((mistake) => mistake.offset)).toEqual(
      before.mistakes.map((mistake) => mistake.offset + "Bonjour.\n\n".length),
    );
  });

  it("places nothing in a paragraph edited since the pass, and keeps the others", async () => {
    const { page, doc } = french(`${errors.text}\n\n${errors.text}`);

    await doc.pass();
    page.text = `${errors.text}\n\n${errors.text.replace("hier", "avant-hier")}`;
    const { mistakes } = doc.picture();

    expect(mistakes.map((mistake) => mistake.text)).toEqual(["cafe", "manger"]);
    expect(
      mistakes.every((mistake) => mistake.offset < errors.text.length),
    ).toBe(true);
  });
});

describe("corrected", () => {
  const before = `Bonjour.\n\n${errors.text}`;
  const at = before.indexOf("cafe");
  // One of the server's own replacements, one character longer than the word.
  const replacement = { offset: at, length: "cafe".length, value: "cafés" };

  it("keeps the other mistakes of the paragraph on their words, moved, not the corrected one", async () => {
    const { page, doc } = french(before);
    await doc.pass();

    page.text = replaced(before, at, replacement.length, replacement.value);
    doc.corrected(markdown(before), replacement);
    const { mistakes } = doc.picture();

    expect(mistakes.map((mistake) => [mistake.text, mistake.offset])).toEqual([
      ["manger", before.indexOf("manger") + 1],
    ]);
  });

  it("builds a second correction on the guess the first one left", async () => {
    const { page, doc } = french(before);
    await doc.pass();

    const once = replaced(before, at, replacement.length, replacement.value);
    page.text = once;
    doc.corrected(markdown(before), replacement);
    // The paragraph is known by its guess alone now, until the server has answered again.
    const later = once.indexOf("hier");
    page.text = replaced(once, later, 4, "avant-hier");
    doc.corrected(markdown(once), {
      offset: later,
      length: 4,
      value: "avant-hier",
    });

    expect(doc.picture().mistakes.map((mistake) => mistake.text)).toEqual([
      "manger",
    ]);
  });

  it("still asks about the corrected paragraph, and takes the answer over the guess", async () => {
    const { page, server, doc } = french(before);
    await doc.pass();

    page.text = replaced(before, at, replacement.length, replacement.value);
    doc.corrected(markdown(before), replacement);
    server.answerWith(answering("fr-clean.json"));

    expect(await doc.pass()).toEqual(DONE);
    expect(server.calls.map((call) => call.text)).toEqual([
      `Bonjour.\n${errors.text}`,
      replaced(errors.text, errors.text.indexOf("cafe"), 4, "cafés"),
    ]);
    expect(doc.picture().mistakes).toEqual([]);
  });

  it("changes nothing for an offset in the code of a paragraph", async () => {
    const text = `Lancez \`npm ci\`. ${errors.text}`;
    const { page, doc } = french(text);
    await doc.pass();

    const code = text.indexOf("npm ci");
    page.text = replaced(text, code, 6, "npm install");
    const picture = doc.picture();
    doc.corrected(markdown(text), {
      offset: code,
      length: 6,
      value: "npm install",
    });

    expect(doc.picture()).toBe(picture);
    expect(picture.mistakes.map((mistake) => mistake.text)).toEqual([
      "cafe",
      "manger",
    ]);
  });

  it("changes nothing for a paragraph gone since the write", async () => {
    const { page, doc } = french(before);
    await doc.pass();

    page.text = "Bonjour.";
    const picture = doc.picture();
    doc.corrected(markdown(before), replacement);

    expect(doc.picture()).toBe(picture);
  });
});

describe("stillCovers", () => {
  const text = "Il a manger une pomme.";
  const at = text.indexOf("manger");

  it("is true where the text still reads as expected", () => {
    expect(
      stillCovers(text, { offset: at, length: 6, expected: "manger" }),
    ).toBe(true);
  });

  it("is false once the text moved under the span", () => {
    expect(
      stillCovers(`Hier, ${text}`, {
        offset: at,
        length: 6,
        expected: "manger",
      }),
    ).toBe(false);
  });

  it("is false for a span longer than what is expected", () => {
    expect(
      stillCovers(text, { offset: at, length: 7, expected: "manger" }),
    ).toBe(false);
  });

  it("is true for an insertion of length zero expecting nothing, up to the very end", () => {
    expect(stillCovers(text, { offset: at, length: 0, expected: "" })).toBe(
      true,
    );
    expect(
      stillCovers(text, { offset: text.length, length: 0, expected: "" }),
    ).toBe(true);
  });

  // Each span below reads as expected to a bare slice, which clamps what runs past the end and
  // counts a negative offset from it, so a write there would land where nobody looked.
  it.each([
    [
      "a span running past the end",
      { offset: text.length - 2, length: 6, expected: "e." },
    ],
    [
      "an insertion past the end",
      { offset: text.length + 1, length: 0, expected: "" },
    ],
    ["a negative offset", { offset: -1, length: 0, expected: "" }],
    ["a negative length", { offset: at, length: -1, expected: "" }],
    ["an offset that is NaN", { offset: Number.NaN, length: 0, expected: "" }],
    ["a length that is NaN", { offset: at, length: Number.NaN, expected: "" }],
    [
      "an offset that is no integer",
      { offset: 0.5, length: 2, expected: "Il" },
    ],
    ["a length that is no integer", { offset: 0, length: 1.5, expected: "I" }],
    [
      "an infinite length",
      {
        offset: at,
        length: Number.POSITIVE_INFINITY,
        expected: text.slice(at),
      },
    ],
  ])("is false for %s", (_label, span) => {
    expect(stillCovers(text, span)).toBe(false);
  });

  type Covered = Parameters<typeof stillCovers>[1];

  it.each([
    [
      "a text that is no string",
      untyped<string>(undefined),
      { offset: 0, length: 0, expected: "" },
    ],
    [
      "an expected text that is no string",
      text,
      untyped<Covered>({ offset: 0, length: 0 }),
    ],
    ["no span at all", text, untyped<Covered>(null)],
  ])("is false for %s", (_label, current, span) => {
    expect(stillCovers(current, span)).toBe(false);
  });
});
