// SPDX-License-Identifier: LGPL-3.0-or-later
// Copyright (C) 2026 Adrien Kara

import { afterEach, describe, expect, it, vi } from "vitest";
import { fixtures, loadAnswer, loadCase, untyped } from "../test/helpers.js";
import {
  type CheckResult,
  check,
  languages,
  type ServerConfig,
} from "./languagetool.js";

interface FetchCall {
  url: string;
  init: RequestInit;
  headers: Headers;
  body: string;
  params: URLSearchParams;
}

type Reply = Response | ((url: string, init: RequestInit) => unknown);

/** Replaces `fetch` with a recorder. `afterEach` puts the real one back. */
function stubFetch(reply: Reply): FetchCall[] {
  const calls: FetchCall[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const body = init.body === undefined ? "" : String(init.body);
    calls.push({
      url,
      init,
      headers: new Headers(init.headers),
      body,
      params: new URLSearchParams(body),
    });
    return typeof reply === "function" ? reply(url, init) : reply;
  });
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

/** JSON, as the server answers on success. */
function jsonReply(body: unknown, status = 200): Response {
  return new Response(typeof body === "string" ? body : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/** Plain text, as the server answers a refusal. */
function textReply(body: string, status: number): Response {
  return new Response(body, {
    status,
    headers: { "content-type": "text/plain" },
  });
}

// A time budget is only proved against a server that takes its time, and a stub deaf to the abort
// signal would hang the test instead of failing it. The reply is built on each call because a
// Response can only be read once.
function delayedReply(reply: () => Response, delayMs: number): Reply {
  return (_url, init) =>
    new Promise<Response>((resolve, reject) => {
      const timer = setTimeout(() => resolve(reply()), delayMs);
      init.signal?.addEventListener("abort", () => {
        clearTimeout(timer);
        reject(init.signal?.reason);
      });
    });
}

/** The smallest valid configuration, overridden case by case. */
function config(overrides: Partial<ServerConfig> = {}): ServerConfig {
  return { url: "https://lt.example/v2", ...overrides };
}

const RESULT_KEYS = ["confidence", "detectedLanguage", "failure", "matches"];
const KINDS = ["unreachable", "auth", "quota", "malformed"];

/** A failure always yields an empty result, never partial matches. */
function expectSilentFailure(result: CheckResult, kind: string): void {
  expect(result.matches).toEqual([]);
  expect(result.detectedLanguage).toBeNull();
  // A refused answer is no measurement: a confidence read out of it would hand the caller a
  // language to impose on the strength of nothing.
  expect(result.confidence).toBeNull();
  expect(result.failure?.kind).toBe(kind);
  expect(typeof result.failure?.detail).toBe("string");
  expect(result.failure?.detail).not.toBe("");
}

describe("check, the request", () => {
  const clean = loadCase("fr-clean.json");
  const ok = (): Response => jsonReply(clean.body);

  it("posts to <url>/check as a urlencoded form", async () => {
    const calls = stubFetch(ok());

    await check("Bonjour tout le monde.", config());

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://lt.example/v2/check");
    expect(calls[0].init.method).toBe("POST");
    expect(calls[0].headers.get("Content-Type")).toBe(
      "application/x-www-form-urlencoded",
    );
  });

  it("tolerates a server URL ending with slashes", async () => {
    const calls = stubFetch(ok());

    await check("Bonjour.", config({ url: "https://lt.example/v2///" }));

    expect(calls[0].url).toBe("https://lt.example/v2/check");
  });

  it("passes the text as is, emoji outside the basic plane included", async () => {
    const emoji = loadCase("emoji-offsets.json");
    const calls = stubFetch(ok());

    await check(emoji.text, config({ language: "fr" }));

    expect(calls[0].params.get("text")).toBe(emoji.text);
  });

  it("defaults the language to auto", async () => {
    const calls = stubFetch(ok());

    await check("Bonjour.", config());

    expect(calls[0].params.get("language")).toBe("auto");
  });

  it("passes the configured language code", async () => {
    const calls = stubFetch(ok());

    await check("Bonjour.", config({ language: "fr-FR" }));

    expect(calls[0].params.get("language")).toBe("fr-FR");
  });

  it("sends motherTongue when configured", async () => {
    const calls = stubFetch(ok());

    await check("Bonjour.", config({ language: "fr", motherTongue: "fr" }));

    expect(calls[0].params.get("motherTongue")).toBe("fr");
  });

  it("leaves motherTongue out when not configured", async () => {
    const calls = stubFetch(ok());

    await check("Bonjour.", config({ language: "fr" }));

    expect(calls[0].params.has("motherTongue")).toBe(false);
  });

  it("sends preferredVariants as a comma-separated list", async () => {
    const calls = stubFetch(ok());

    await check(
      "Bonjour.",
      config({ language: "auto", preferredVariants: ["fr-FR", "en-US"] }),
    );

    expect(calls[0].params.get("preferredVariants")).toBe("fr-FR,en-US");
  });

  it("leaves preferredVariants out when the language is not auto", async () => {
    // The server answers 400 in that case, as the capture shows.
    const refusal = loadCase("error-400-preferred-variants.txt");
    expect(refusal.body).toMatch(/you didn't specify 'language=auto'/);

    const calls = stubFetch(ok());

    await check(
      "Bonjour.",
      config({ language: "fr", preferredVariants: ["fr-FR"] }),
    );

    expect(calls[0].params.has("preferredVariants")).toBe(false);
  });

  it("adds no parameter for an empty preferredVariants", async () => {
    const calls = stubFetch(ok());

    await check(
      "Bonjour.",
      config({ language: "auto", preferredVariants: [] }),
    );

    expect(calls[0].params.has("preferredVariants")).toBe(false);
  });

  it("sends level=picky in picky mode", async () => {
    const calls = stubFetch(ok());

    await check("Bonjour.", config({ language: "fr", picky: true }));

    expect(calls[0].params.get("level")).toBe("picky");
  });

  it("sends no level without picky mode", async () => {
    const calls = stubFetch(ok());

    await check("Bonjour.", config({ language: "fr", picky: false }));

    expect(calls[0].params.has("level")).toBe(false);
  });

  it("sends no credential: no Authorization header, no username, no apiKey", async () => {
    const calls = stubFetch(ok());

    await check("Bonjour.", config({ language: "fr" }));

    expect(calls[0].headers.has("Authorization")).toBe(false);
    expect(calls[0].params.has("username")).toBe(false);
    expect(calls[0].params.has("apiKey")).toBe(false);
  });

  it.each([
    ["empty string", ""],
    ["spaces", "   "],
    ["spaces and line breaks", " \n\t\r\n "],
    ["non-breaking spaces", "  "],
  ])(
    "sends no request for a text without content (%s)",
    async (_label, text) => {
      const calls = stubFetch(ok());

      const result = await check(text, config({ language: "fr" }));

      expect(calls).toHaveLength(0);
      expect(result).toStrictEqual({
        matches: [],
        detectedLanguage: null,
        confidence: null,
        failure: null,
      });
    },
  );

  it.each([
    ["undefined", undefined],
    ["null", null],
    ["number", 42],
    ["object", {}],
  ])(
    "sends no request and does not throw for a text that is not a string (%s)",
    async (_label, text) => {
      const calls = stubFetch(ok());

      const result = await check(untyped(text), config({ language: "fr" }));

      expect(calls).toHaveLength(0);
      expect(result.failure).toBeNull();
      expect(result.matches).toEqual([]);
    },
  );
});

describe("check, the answer", () => {
  it("normalises the matches of a faulty French text", async () => {
    const fixture = loadCase("fr-errors.json");
    stubFetch(jsonReply(fixture.body));

    const result = await check(fixture.text, config({ language: "fr" }));

    expect(result.failure).toBeNull();
    expect(result.matches).toHaveLength(2);

    const [typo, grammar] = result.matches;

    expect(typo.offset).toBe(15);
    expect(typo.length).toBe(4);
    expect(typo.ruleId).toBe("FR_SPELLING_RULE");
    expect(typo.categoryId).toBe("TYPOS");
    expect(typo.message).toBe("Faute de frappe possible trouvée.");
    expect(typo.replacements[0]).toBe("café");
    expect(fixture.text.slice(typo.offset, typo.offset + typo.length)).toBe(
      "cafe",
    );

    expect(grammar.offset).toBe(26);
    expect(grammar.length).toBe(6);
    expect(grammar.ruleId).toBe("R_VAVOIR_VINF");
    expect(grammar.categoryId).toBe("CAT_HOMONYMES_PARONYMES");
    expect(grammar.replacements).toEqual(["mangé"]);
    expect(
      fixture.text.slice(grammar.offset, grammar.offset + grammar.length),
    ).toBe("manger");
  });

  it("gives replacements as strings, not objects", async () => {
    const fixture = loadCase("fr-errors.json");
    stubFetch(jsonReply(fixture.body));

    const result = await check(fixture.text, config({ language: "fr" }));

    for (const match of result.matches) {
      expect(match.replacements.length).toBeGreaterThan(0);
      for (const replacement of match.replacements)
        expect(typeof replacement).toBe("string");
    }
  });

  it("gives a match only the contract fields", async () => {
    const fixture = loadCase("fr-errors.json");
    stubFetch(jsonReply(fixture.body));

    const result = await check(fixture.text, config({ language: "fr" }));

    expect(Object.keys(result.matches[0]).sort()).toEqual([
      "categoryId",
      "categoryName",
      "issueType",
      "length",
      "message",
      "offset",
      "replacements",
      "ruleId",
    ]);
  });

  it("gives empty matches and no failure for a text without mistake", async () => {
    const fixture = loadCase("fr-clean.json");
    stubFetch(jsonReply(fixture.body));

    const result = await check(fixture.text, config({ language: "fr" }));

    expect(result.matches).toEqual([]);
    expect(result.failure).toBeNull();
    expect(result.detectedLanguage).toBe("fr");
  });

  it("reports the detected language when the language is auto", async () => {
    const fixture = loadCase("auto-english.json");
    stubFetch(jsonReply(fixture.body));

    const result = await check(fixture.text, config({ language: "auto" }));

    expect(result.detectedLanguage).toBe("en-US");
    expect(result.failure).toBeNull();
    expect(result.matches.map((match) => match.ruleId)).toEqual([
      "EN_A_VS_AN",
      "MORFOLOGIK_RULE_EN_US",
    ]);
  });

  it("reports the detection, not the requested language, when the language is forced", async () => {
    // The server always detects, even when the language is imposed.
    const fixture = loadAnswer("fr-forced-on-english.json");
    expect(fixture.json.language.code).toBe("fr");
    expect(fixture.json.language.detectedLanguage.code).toBe("en-US");

    stubFetch(jsonReply(fixture.body));

    const result = await check(fixture.text, config({ language: "fr" }));

    expect(result.detectedLanguage).toBe("en-US");
  });

  it("falls back on the language of the answer without a detectedLanguage block", async () => {
    stubFetch(jsonReply({ language: { code: "fr" }, matches: [] }));

    const result = await check("Bonjour.", config({ language: "fr" }));

    expect(result.detectedLanguage).toBe("fr");
    expect(result.failure).toBeNull();
  });

  it("reports no language without any language block at all", async () => {
    stubFetch(jsonReply({ matches: [] }));

    const result = await check("Bonjour.", config({ language: "fr" }));

    expect(result.detectedLanguage).toBeNull();
    expect(result.failure).toBeNull();
  });

  it("gives a successful result only the contract fields", async () => {
    stubFetch(jsonReply(loadCase("fr-errors.json").body));

    const result = await check("Bonjour.", config({ language: "fr" }));

    expect(Object.keys(result).sort()).toEqual(RESULT_KEYS);
  });

  it("reports the confidence of the detection", async () => {
    const fixture = loadAnswer("fr-errors.json");
    stubFetch(jsonReply(fixture.body));

    const result = await check(fixture.text, config({ language: "fr" }));

    // Read back from the capture: the number the server gave is the only one worth anything, and
    // the caller decides from it whether the language may be imposed on the requests that follow.
    expect(result.confidence).toBe(
      fixture.json.language.detectedLanguage.confidence,
    );
    expect(result.confidence).toBe(0.99);
  });

  it("gives back a confidence short of certainty as the server gave it", async () => {
    // Real capture, 0.891. Rounded either way it would cross the threshold the caller compares
    // against, and a short paragraph sits exactly there.
    const fixture = loadAnswer("fr-clean.json");
    stubFetch(jsonReply(fixture.body));

    const result = await check(fixture.text, config({ language: "fr" }));

    expect(result.confidence).toBe(
      fixture.json.language.detectedLanguage.confidence,
    );
    expect(result.confidence).toBe(0.891);
  });

  it("reports the detection's confidence, not the request's, when the language is forced", async () => {
    const fixture = loadCase("fr-forced-on-english.json");
    stubFetch(jsonReply(fixture.body));

    const result = await check(fixture.text, config({ language: "fr" }));

    expect(result.detectedLanguage).toBe("en-US");
    expect(result.confidence).toBe(0.99);
  });

  it("gives a null confidence for a detection that carries none", async () => {
    stubFetch(
      jsonReply({
        language: { code: "fr", detectedLanguage: { code: "fr" } },
        matches: [],
      }),
    );

    const result = await check("Bonjour.", config({ language: "fr" }));

    expect(result.detectedLanguage).toBe("fr");
    expect(result.confidence).toBeNull();
    expect(result.failure).toBeNull();
  });

  it("gives a null confidence without a detectedLanguage block", async () => {
    // It is read at language.detectedLanguage.confidence and nowhere else: the language the
    // request asked for is no measurement of anything.
    stubFetch(
      jsonReply({ language: { code: "fr", confidence: 0.99 }, matches: [] }),
    );

    const result = await check("Bonjour.", config({ language: "fr" }));

    expect(result.detectedLanguage).toBe("fr");
    expect(result.confidence).toBeNull();
    expect(result.failure).toBeNull();
  });

  it("gives a null confidence without any language block at all", async () => {
    stubFetch(jsonReply({ matches: [] }));

    const result = await check("Bonjour.", config({ language: "fr" }));

    expect(result.detectedLanguage).toBeNull();
    expect(result.confidence).toBeNull();
    expect(result.failure).toBeNull();
  });

  it("keeps a confidence of zero, a measurement like any other", async () => {
    // A low score is the very thing the caller watches for, so it must not read as a missing one.
    stubFetch(
      jsonReply({
        language: {
          code: "it",
          detectedLanguage: { code: "it", confidence: 0 },
        },
        matches: [],
      }),
    );

    const result = await check("Il a manger.", config({ language: "auto" }));

    expect(result.confidence).toBe(0);
    expect(result.detectedLanguage).toBe("it");
  });

  it.each([
    ["a string", "0.99"],
    ["null", null],
    ["a boolean", true],
    ["an object", {}],
    ["an array", [0.99]],
    ["an empty string", ""],
  ])(
    "gives a null confidence for one that is not a number (%s)",
    async (_label, confidence) => {
      stubFetch(
        jsonReply({
          language: {
            code: "fr",
            detectedLanguage: { code: "fr", confidence },
          },
          matches: [],
        }),
      );

      const result = await check("Bonjour.", config({ language: "fr" }));

      // A caller comparing it to a threshold must not read "0.99", true or an empty string as a
      // score. The rest of the answer stays usable.
      expect(result.confidence).toBeNull();
      expect(result.detectedLanguage).toBe("fr");
      expect(result.failure).toBeNull();
    },
  );

  it("gives a null confidence for one JSON spells as infinite", async () => {
    // 1e400 parses to Infinity, which passes any threshold while measuring nothing.
    stubFetch(
      jsonReply(
        '{"language":{"code":"fr","detectedLanguage":{"code":"fr","confidence":1e400}},"matches":[]}',
      ),
    );

    const result = await check("Bonjour.", config({ language: "fr" }));

    expect(result.confidence).toBeNull();
    expect(result.detectedLanguage).toBe("fr");
    expect(result.failure).toBeNull();
  });

  it("gives an empty array for a match without replacement", async () => {
    stubFetch(
      jsonReply({
        language: { code: "fr" },
        matches: [
          {
            message: "Nothing to suggest.",
            offset: 3,
            length: 2,
            rule: { id: "SOME_RULE", category: { id: "MISC" } },
          },
        ],
      }),
    );

    const result = await check("Bonjour.", config({ language: "fr" }));

    expect(result.matches[0].replacements).toEqual([]);
    expect(result.failure).toBeNull();
  });

  it("carries the kind of each mistake of a faulty French text", async () => {
    const fixture = loadAnswer("fr-errors.json");
    stubFetch(jsonReply(fixture.body));

    const result = await check(fixture.text, config({ language: "fr" }));

    const [typo, grammar] = result.matches;

    // Read back from the capture, then spelled out, because the two real values are what a family
    // has to exist for. The second one is why there is a default family at all: the server calls
    // a French agreement mistake uncategorized, so a kind nobody recognises is the ordinary case.
    expect(typo.issueType).toBe(fixture.json.matches[0].rule.issueType);
    expect(typo.issueType).toBe("misspelling");
    expect(grammar.issueType).toBe(fixture.json.matches[1].rule.issueType);
    expect(grammar.issueType).toBe("uncategorized");
  });

  it("carries issueType, the one field that does not change with the language", async () => {
    // The French capture names its category CAT_HOMONYMES_PARONYMES, which only a French rule set
    // has. issueType is spelled in the same words whatever the language, which is why the family of
    // a mistake is keyed on it and not on categoryId.
    const fixture = loadCase("fr-errors.json");
    stubFetch(jsonReply(fixture.body));

    const result = await check(fixture.text, config({ language: "fr" }));

    const grammar = result.matches[1];

    expect(grammar.ruleId).toBe("R_VAVOIR_VINF");
    expect(grammar.categoryId).toBe("CAT_HOMONYMES_PARONYMES");
    expect(grammar.issueType).toBe("uncategorized");
  });

  it.each([
    "fr-errors.json",
    "auto-english.json",
    "emoji-offsets.json",
    "fr-forced-on-english.json",
  ])(
    "carries the issueType the server sent on every match of %s",
    async (file) => {
      const fixture = loadAnswer(file);
      stubFetch(jsonReply(fixture.body));

      const result = await check(fixture.text, config(fixture.params));

      expect(result.failure).toBeNull();
      expect(result.matches.length).toBeGreaterThan(0);
      expect(result.matches.map((match) => match.issueType)).toEqual(
        fixture.json.matches.map((match) => match.rule.issueType),
      );
      // A real capture always names one, so an empty value would mean the field is read somewhere
      // other than rule.issueType.
      for (const match of result.matches) expect(match.issueType).not.toBe("");
    },
  );

  it("gives an empty string for a rule with no issueType", async () => {
    // Not every rule set fills it in, and a missing field must not become the string "undefined"
    // on its way to a lookup table.
    stubFetch(
      jsonReply({
        language: { code: "fr" },
        matches: [
          {
            message: "Nothing to say about the kind.",
            offset: 3,
            length: 2,
            replacements: [{ value: "café" }],
            rule: { id: "SOME_RULE", category: { id: "MISC" } },
          },
        ],
      }),
    );

    const result = await check("Bonjour.", config({ language: "fr" }));

    expect(result.matches[0].issueType).toBe("");
    expect(result.matches[0].ruleId).toBe("SOME_RULE");
    expect(result.matches[0].categoryId).toBe("MISC");
    expect(result.failure).toBeNull();
  });

  it("keeps a match with no rule block at all", async () => {
    // The offsets are what the mark is drawn from, and they are there. A match that says nothing
    // about its kind is no reason to lose the mistake.
    stubFetch(
      jsonReply({
        language: { code: "fr" },
        matches: [
          {
            message: "Something is wrong.",
            offset: 3,
            length: 2,
            replacements: [{ value: "café" }],
          },
        ],
      }),
    );

    const result = await check("Bonjour.", config({ language: "fr" }));

    expect(result.failure).toBeNull();
    expect(result.matches).toHaveLength(1);
    expect(result.matches[0].issueType).toBe("");
    expect(result.matches[0].ruleId).toBe("");
    expect(result.matches[0].categoryId).toBe("");
    expect(result.matches[0].offset).toBe(3);
    expect(result.matches[0].replacements).toEqual(["café"]);
  });

  it.each([
    ["a number", 42],
    ["null", null],
    ["a boolean", true],
    ["an object", { name: "misspelling" }],
    ["an array", ["misspelling"]],
    ["an empty object", {}],
  ])(
    "gives an empty string for an issueType that is not a string (%s)",
    async (_label, issueType) => {
      // It picks a family from a table of five names, so anything but a string has to read as a
      // kind nobody named rather than travel on.
      stubFetch(
        jsonReply({
          language: { code: "fr" },
          matches: [
            {
              message: "Faute de frappe possible trouvée.",
              offset: 3,
              length: 2,
              replacements: [{ value: "café" }],
              rule: { id: "SOME_RULE", issueType, category: { id: "TYPOS" } },
            },
          ],
        }),
      );

      const result = await check("Bonjour.", config({ language: "fr" }));

      expect(result.matches[0].issueType).toBe("");
      // One unreadable field is no reason to drop a mistake the user can see marked.
      expect(result.matches[0].ruleId).toBe("SOME_RULE");
      expect(result.matches[0].categoryId).toBe("TYPOS");
      expect(result.failure).toBeNull();
    },
  );

  it("keeps an empty issueType empty", async () => {
    stubFetch(
      jsonReply({
        language: { code: "fr" },
        matches: [
          {
            message: "Faute de frappe possible trouvée.",
            offset: 3,
            length: 2,
            rule: { id: "SOME_RULE", issueType: "", category: { id: "TYPOS" } },
          },
        ],
      }),
    );

    const result = await check("Bonjour.", config({ language: "fr" }));

    expect(result.matches[0].issueType).toBe("");
    expect(result.failure).toBeNull();
  });

  // The name the server gives the category of a mistake comes back in the language the text was
  // checked in, and it tells a typo from a homonym where an issue type folds both into one family.
  // It is finer than any word this client would write and already translated, but it is not
  // stable, which is why a family stays keyed on issueType and the name is only shown.

  it("names each category of a faulty French text in the language of the check", async () => {
    const fixture = loadAnswer("fr-errors.json");
    stubFetch(jsonReply(fixture.body));

    const result = await check(fixture.text, config({ language: "fr" }));

    const [typo, grammar] = result.matches;

    // Read back from the capture, then spelled out, because a test that only compared the field to
    // itself would agree with any field.
    expect(typo.categoryName).toBe(fixture.json.matches[0].rule.category.name);
    expect(typo.categoryName).toBe("Faute de frappe possible");
    expect(grammar.categoryName).toBe(
      fixture.json.matches[1].rule.category.name,
    );
    // The French rule set writes the typographic apostrophe, U+2019. A straight one would mean the
    // name was rebuilt on the way rather than passed on as the server sent it.
    expect(grammar.categoryName.startsWith("Confusion d’homonymes")).toBe(true);
    expect(grammar.categoryName).not.toContain("'");
  });

  it("names the same category id in the language the text was checked in", async () => {
    // Both captures flag a typo under the id TYPOS, and the id says nothing to whoever writes.
    const french = loadCase("fr-errors.json");
    const english = loadCase("auto-english.json");
    const bodies = [french.body, english.body];
    stubFetch(() => jsonReply(bodies.shift()));

    const inFrench = await check(french.text, config({ language: "fr" }));
    const inEnglish = await check(english.text, config({ language: "auto" }));

    const typoFr = inFrench.matches[0];
    const typoEn = inEnglish.matches[1];

    expect(typoFr.categoryId).toBe("TYPOS");
    expect(typoEn.categoryId).toBe(typoFr.categoryId);
    expect(typoFr.categoryName).toBe("Faute de frappe possible");
    expect(typoEn.categoryName).toBe("Possible Typo");
  });

  it.each([
    "fr-errors.json",
    "auto-english.json",
    "emoji-offsets.json",
    "fr-forced-on-english.json",
  ])(
    "carries the category name the server sent on every match of %s",
    async (file) => {
      const fixture = loadAnswer(file);
      stubFetch(jsonReply(fixture.body));

      const result = await check(fixture.text, config(fixture.params));

      expect(result.failure).toBeNull();
      expect(result.matches.length).toBeGreaterThan(0);
      expect(result.matches.map((match) => match.categoryName)).toEqual(
        fixture.json.matches.map((match) => match.rule.category.name),
      );
      // An empty value would mean the field is read somewhere other than rule.category.name, and
      // a value equal to the id would mean it is read one level too high.
      for (const match of result.matches) {
        expect(match.categoryName).not.toBe("");
        expect(match.categoryName).not.toBe(match.categoryId);
      }
    },
  );

  it("gives an empty name for a rule with no category at all", async () => {
    stubFetch(
      jsonReply({
        language: { code: "fr" },
        matches: [
          {
            message: "Nothing to say about the category.",
            offset: 3,
            length: 2,
            replacements: [{ value: "café" }],
            rule: { id: "SOME_RULE", issueType: "misspelling" },
          },
        ],
      }),
    );

    const result = await check("Bonjour.", config({ language: "fr" }));

    expect(result.matches[0].categoryName).toBe("");
    expect(result.matches[0].categoryId).toBe("");
    expect(result.matches[0].issueType).toBe("misspelling");
    expect(result.failure).toBeNull();
  });

  it("gives an empty name for a category with an id but no name", async () => {
    // The name is optional in the server's own answer, and a missing field must not become the
    // string "undefined" in the view.
    stubFetch(
      jsonReply({
        language: { code: "fr" },
        matches: [
          {
            message: "Faute de frappe possible trouvée.",
            offset: 3,
            length: 2,
            replacements: [{ value: "café" }],
            rule: {
              id: "SOME_RULE",
              issueType: "misspelling",
              category: { id: "TYPOS" },
            },
          },
        ],
      }),
    );

    const result = await check("Bonjour.", config({ language: "fr" }));

    expect(result.matches[0].categoryName).toBe("");
    expect(result.matches[0].categoryId).toBe("TYPOS");
    expect(result.failure).toBeNull();
  });

  it.each([
    ["a number", 42],
    ["zero", 0],
    ["null", null],
    ["a boolean", true],
    ["an object", { name: "Concordances" }],
    ["an array", ["Concordances"]],
    ["an empty object", {}],
  ])(
    "gives an empty string for a category name that is not a string (%s)",
    async (_label, name) => {
      // It is shown to a human as it is, so anything but a string has to read as a category nobody
      // named rather than travel on to the view.
      stubFetch(
        jsonReply({
          language: { code: "fr" },
          matches: [
            {
              message: "Faute de frappe possible trouvée.",
              offset: 3,
              length: 2,
              replacements: [{ value: "café" }],
              rule: {
                id: "SOME_RULE",
                issueType: "misspelling",
                category: { id: "TYPOS", name },
              },
            },
          ],
        }),
      );

      const result = await check("Bonjour.", config({ language: "fr" }));

      expect(result.matches[0].categoryName).toBe("");
      expect(result.matches[0].categoryId).toBe("TYPOS");
      expect(result.matches[0].issueType).toBe("misspelling");
      expect(result.failure).toBeNull();
    },
  );

  it("keeps an empty category name empty", async () => {
    stubFetch(
      jsonReply({
        language: { code: "fr" },
        matches: [
          {
            message: "Faute de frappe possible trouvée.",
            offset: 3,
            length: 2,
            rule: { id: "SOME_RULE", category: { id: "TYPOS", name: "" } },
          },
        ],
      }),
    );

    const result = await check("Bonjour.", config({ language: "fr" }));

    expect(result.matches[0].categoryName).toBe("");
    expect(result.failure).toBeNull();
  });

  it("names no category for a match with no rule block at all", async () => {
    stubFetch(
      jsonReply({
        language: { code: "fr" },
        matches: [
          {
            message: "Something is wrong.",
            offset: 3,
            length: 2,
            replacements: [{ value: "café" }],
          },
        ],
      }),
    );

    const result = await check("Bonjour.", config({ language: "fr" }));

    expect(result.matches).toHaveLength(1);
    expect(result.matches[0].categoryName).toBe("");
    expect(result.matches[0].categoryId).toBe("");
    expect(result.matches[0].issueType).toBe("");
    expect(result.failure).toBeNull();
  });

  it("puts a category name on a match and nowhere else", async () => {
    // On the result itself it would be a fifth key the caller never asked for.
    stubFetch(jsonReply({ language: { code: "fr" }, matches: "not a list" }));

    const result = await check("Bonjour.", config({ language: "fr" }));

    expect(result.matches).toEqual([]);
    expect(result.failure?.kind).toBe("malformed");
    expect("categoryName" in result).toBe(false);
  });

  it("gives a failure only the contract fields", async () => {
    // The caller reads `failure` first and `matches` after it, whatever went wrong.
    stubFetch(jsonReply("not JSON at all"));

    const result = await check("Bonjour.", config({ language: "fr" }));

    expect(Object.keys(result).sort()).toEqual(RESULT_KEYS);
    expect(result.matches).toEqual([]);
    expect(result.failure?.kind).toBe("malformed");
  });

  it("gives a refused answer no match, hence no kind of mistake", async () => {
    stubFetch(textReply(loadCase("error-403-auth.txt").body, 403));

    const result = await check("Bonjour.", config({ language: "fr" }));

    expect(Object.keys(result).sort()).toEqual(RESULT_KEYS);
    expect(result.matches).toEqual([]);
    expect(result.failure?.kind).toBe("auth");
  });
});

describe("check, the failures", () => {
  it("reports an unreachable server as unreachable", async () => {
    stubFetch(() => {
      throw new TypeError("NetworkError when attempting to fetch resource.");
    });

    const result = await check("Bonjour.", config({ language: "fr" }));

    expectSilentFailure(result, "unreachable");
    expect(result.failure?.detail).toMatch(/NetworkError/);
  });

  it("reports a fetch that rejects asynchronously as unreachable", async () => {
    stubFetch(() => Promise.reject(new Error("getaddrinfo ENOTFOUND")));

    const result = await check("Bonjour.", config({ language: "fr" }));

    expectSilentFailure(result, "unreachable");
  });

  it("reports the cause of a network failure in the detail", async () => {
    // Without it, a refused certificate, a silent DNS and a closed port all give "fetch failed".
    stubFetch(() => {
      throw new TypeError("fetch failed", {
        cause: new Error("self-signed certificate in certificate chain"),
      });
    });

    const result = await check("Bonjour.", config({ language: "fr" }));

    expectSilentFailure(result, "unreachable");
    expect(result.failure?.detail).toMatch(/self-signed certificate/);
  });

  it("keeps an error without cause readable", async () => {
    stubFetch(() => {
      throw new TypeError("NetworkError when attempting to fetch resource.");
    });

    const result = await check("Bonjour.", config({ language: "fr" }));

    expectSilentFailure(result, "unreachable");
    expect(result.failure?.detail).toBe(
      "TypeError: NetworkError when attempting to fetch resource.",
    );
  });

  it("reports an invalid server URL as unreachable, without throwing", async () => {
    stubFetch(() => {
      throw new TypeError("Failed to parse URL");
    });

    const result = await check("Bonjour.", config({ url: undefined }));

    expectSilentFailure(result, "unreachable");
  });

  it("reports status 429 as quota", async () => {
    stubFetch(textReply("Error: too many requests", 429));

    const result = await check("Bonjour.", config({ language: "fr" }));

    expectSilentFailure(result, "quota");
    expect(result.failure?.detail).toMatch(/429/);
  });

  it("reports status 401 as auth", async () => {
    stubFetch(textReply("Error: unauthorized", 401));

    const result = await check("Bonjour.", config({ language: "fr" }));

    expectSilentFailure(result, "auth");
    expect(result.failure?.detail).toMatch(/401/);
  });

  it("reports the real 403 as auth, with the server message", async () => {
    const fixture = loadCase("error-403-auth.txt");
    expect(fixture.status).toBe(403);
    stubFetch(textReply(fixture.body, 403));

    const result = await check(fixture.text, config({ language: "fr" }));

    expectSilentFailure(result, "auth");
    expect(result.failure?.detail).toMatch(/403/);
    expect(result.failure?.detail).toMatch(/AuthException/);
  });

  it("reports the real 400 as malformed", async () => {
    const fixture = loadCase("error-400-preferred-variants.txt");
    stubFetch(textReply(fixture.body, 400));

    const result = await check(fixture.text, config({ language: "fr" }));

    expectSilentFailure(result, "malformed");
    expect(result.failure?.detail).toMatch(/400/);
  });

  it.each([500, 502, 503, 504])(
    "reports status %i as unreachable, the service is down",
    async (status) => {
      stubFetch(textReply("<html><body>Bad Gateway</body></html>", status));

      const result = await check("Bonjour.", config({ language: "fr" }));

      expectSilentFailure(result, "unreachable");
      expect(result.failure?.detail).toMatch(new RegExp(String(status)));
    },
  );

  it("truncates the detail, since the server may answer at great length", async () => {
    stubFetch(textReply(`Error: ${"x".repeat(5000)}`, 400));

    const result = await check("Bonjour.", config({ language: "fr" }));

    expectSilentFailure(result, "malformed");
    expect(result.failure?.detail.length).toBeLessThan(500);
  });

  it("reports a 200 answer that is not JSON as malformed", async () => {
    stubFetch(
      textReply("<html><title>Authentication portal</title></html>", 200),
    );

    const result = await check("Bonjour.", config({ language: "fr" }));

    expectSilentFailure(result, "malformed");
  });

  it("reports an empty 200 answer as malformed", async () => {
    stubFetch(textReply("", 200));

    const result = await check("Bonjour.", config({ language: "fr" }));

    expectSilentFailure(result, "malformed");
  });

  it.each([
    ["no matches field", { language: { code: "fr" } }],
    ["matches that is not an array", { matches: "none" }],
    ["null matches", { matches: null }],
    ["JSON that is an array", []],
    ["JSON that is a string", '"hello"'],
    ["JSON that is null", "null"],
    ["missing offset", { matches: [{ length: 2 }] }],
    ["non-numeric offset", { matches: [{ offset: "15", length: 2 }] }],
    ["missing length", { matches: [{ offset: 15 }] }],
    [
      "infinite offset",
      { matches: [{ offset: Number.MAX_VALUE * 2, length: 2 }] },
    ],
  ])(
    "reports an unusable 200 answer (%s) as malformed",
    async (_label, body) => {
      stubFetch(jsonReply(body));

      const result = await check("Bonjour.", config({ language: "fr" }));

      expectSilentFailure(result, "malformed");
    },
  );

  it("reports no confidence once an answer carrying one is refused", async () => {
    // The language block is readable here, the matches are not. A partial reading would let a
    // refused answer decide the language.
    stubFetch(
      jsonReply({
        language: {
          code: "fr",
          detectedLanguage: { code: "fr", confidence: 0.99 },
        },
        matches: [{ offset: "15", length: 2 }],
      }),
    );

    const result = await check("Bonjour.", config({ language: "fr" }));

    expectSilentFailure(result, "malformed");
  });

  it("never throws, whatever the answer", async () => {
    const hostile: (() => unknown)[] = [
      () => {
        throw new Error("boom");
      },
      () => Promise.reject(new Error("boom")),
      () => undefined,
      () => null,
      () => ({}),
      () => textReply("", 200),
      () => textReply("not json", 200),
      () => jsonReply({ matches: [{}] }),
      () => textReply("Error: quota", 429),
      () => textReply("Error: auth", 401),
      () => textReply("Error: server", 500),
      () => new Response("{}", { status: 204 }),
      () => ({
        ok: true,
        status: 200,
        text: () => {
          throw new Error("connection dropped while reading");
        },
      }),
    ];

    for (const reply of hostile) {
      stubFetch(reply);

      const result = await check("Bonjour.", config({ language: "fr" }));

      expect(result.matches).toEqual([]);
      expect(result.confidence).toBeNull();
      expect(KINDS).toContain(result.failure?.kind);
    }
  });

  it("does not throw on a missing configuration", async () => {
    const clean = loadCase("fr-clean.json");
    stubFetch(() => jsonReply(clean.body));

    for (const broken of [undefined, null, {}, { url: 42 }, { url: "" }]) {
      const result = await check("Bonjour.", untyped(broken));

      expect(Object.keys(result).sort(), JSON.stringify(broken)).toEqual(
        RESULT_KEYS,
      );
    }
  });
});

// fetch has no default timeout. Without a bound, a dropped connection leaves the promise pending
// forever and the add-on showing "checking" for good. For someone writing, a silent server and an
// unreachable one are the same thing, hence the same kind.
describe("check, the time budget", () => {
  const clean = loadCase("fr-clean.json");
  const slowServer = (delayMs: number): Reply =>
    delayedReply(() => jsonReply(clean.body), delayMs);

  it("reports an exceeded timeout as unreachable, and names it", async () => {
    stubFetch(slowServer(5000));

    const result = await check(
      "Bonjour.",
      config({ language: "fr", timeoutMs: 20 }),
    );

    expect(result.matches).toEqual([]);
    expect(result.detectedLanguage).toBeNull();
    expect(result.failure?.kind).toBe("unreachable");
    expect(result.failure?.detail).toBe("timeout of 20 ms exceeded");
  });

  it("does not throw on an exceeded timeout", async () => {
    stubFetch(slowServer(5000));

    // An await that returns a value is the proof.
    const result = await check(
      "Bonjour.",
      config({ language: "fr", timeoutMs: 10 }),
    );

    expect(Object.keys(result).sort()).toEqual(RESULT_KEYS);
  });

  it("lets a slow answer within the budget through", async () => {
    stubFetch(slowServer(20));

    const result = await check(
      clean.text,
      config({ language: "fr", timeoutMs: 1000 }),
    );

    expect(result.failure).toBeNull();
    expect(result.matches).toEqual([]);
    expect(result.detectedLanguage).toBe("fr");
  });

  it("lets a slow answer through with the default budget", async () => {
    stubFetch(slowServer(50));

    const result = await check(clean.text, config({ language: "fr" }));

    expect(result.failure).toBeNull();
    expect(result.detectedLanguage).toBe("fr");
  });

  it("hands fetch an abort signal that is not triggered at the start", async () => {
    const calls = stubFetch(jsonReply(clean.body));

    await check("Bonjour.", config({ language: "fr" }));

    const { signal } = calls[0].init;
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(signal?.aborted).toBe(false);
  });

  it("honours a numeric timeout spelled as a string", async () => {
    stubFetch(slowServer(5000));

    const result = await check(
      "Bonjour.",
      config({ language: "fr", timeoutMs: untyped("20") }),
    );

    expect(result.failure?.kind).toBe("unreachable");
    expect(result.failure?.detail).toBe("timeout of 20 ms exceeded");
  });

  it.each([
    ["zero", 0],
    ["negative", -1],
    ["NaN", Number.NaN],
    ["infinite", Number.POSITIVE_INFINITY],
    ["text", "right now"],
    ["null", null],
    ["object", {}],
  ])(
    "falls back on the default for an absurd timeout (%s)",
    async (_label, timeoutMs) => {
      // An unusable value must not doom every check.
      stubFetch(slowServer(30));

      const result = await check(
        clean.text,
        config({ language: "fr", timeoutMs: untyped(timeoutMs) }),
      );

      expect(result.failure).toBeNull();
      expect(result.detectedLanguage).toBe("fr");
    },
  );
});

// Every range handed to the editor is built from these offsets: if the server counted in code
// points or in bytes, every mark placed after an emoji would be shifted. The finding is frozen
// here, on a capture from the real server.
describe("the offsets the server counts in", () => {
  const fixture = loadAnswer("emoji-offsets.json");
  const FAULTY_SEGMENT = "manger";

  it("starts from a reference text that does contain surrogate pairs", () => {
    expect(fixture.text).toBe("Bonjour 👍🙂🎉 à Noël, il a manger une pomme.");
    expect(fixture.text).toHaveLength(45);
    expect([...fixture.text]).toHaveLength(42);
    expect(Buffer.byteLength(fixture.text, "utf8")).toBe(53);
  });

  it("counts in UTF-16 code units", () => {
    const [match] = fixture.json.matches;

    expect(match.offset).toBe(fixture.text.indexOf(FAULTY_SEGMENT));
    expect(match.offset).toBe(28);
    expect(match.length).toBe(FAULTY_SEGMENT.length);
  });

  it("counts neither code points nor UTF-8 bytes", () => {
    const [match] = fixture.json.matches;

    const codePointIndex = [...fixture.text.slice(0, match.offset)].length;
    const byteIndex = Buffer.byteLength(
      fixture.text.slice(0, match.offset),
      "utf8",
    );

    expect(codePointIndex).toBe(25);
    expect(byteIndex).toBe(36);
    expect(match.offset).not.toBe(codePointIndex);
    expect(match.offset).not.toBe(byteIndex);
  });

  it("lands slice(offset, offset + length) on the faulty segment", async () => {
    stubFetch(jsonReply(fixture.body));

    const result = await check(fixture.text, config({ language: "fr" }));

    expect(result.matches).toHaveLength(1);
    const [match] = result.matches;
    expect(fixture.text.slice(match.offset, match.offset + match.length)).toBe(
      FAULTY_SEGMENT,
    );
  });

  it.each([
    ["fr-errors.json", ["cafe", "manger"]],
    ["auto-english.json", ["a", "errror"]],
    ["emoji-offsets.json", ["manger"]],
  ])("holds for the capture %s", (file, segments) => {
    const captured = loadAnswer(file);

    const sliced = captured.json.matches.map((match) =>
      captured.text.slice(match.offset, match.offset + match.length),
    );

    expect(sliced).toEqual(segments);
  });
});

// The list the language picker is filled from. Like check, it never throws: a picker that cannot
// reach the server still has to say so rather than break.
describe("languages", () => {
  // The shape the server answers /languages with, written here and not captured: a fixture is a
  // real answer, and this suite has no business inventing one under test/fixtures.
  const SERVER_LIST = [
    { name: "English (US)", code: "en", longCode: "en-US" },
    { name: "French", code: "fr", longCode: "fr" },
    { name: "French (Canada)", code: "fr", longCode: "fr-CA" },
    { name: "German (Germany)", code: "de", longCode: "de-DE" },
  ];
  const ENTRY_KEYS = ["code", "longCode", "name"];
  const LANGUAGES_KEYS = ["failure", "languages"];

  const listReply = (): Response => jsonReply(SERVER_LIST);

  /** A failure always yields an empty list, never a partial one. */
  function expectNoLanguages(
    result: Awaited<ReturnType<typeof languages>>,
    kind: string,
  ): void {
    expect(result.languages).toEqual([]);
    expect(result.failure?.kind).toBe(kind);
    expect(typeof result.failure?.detail).toBe("string");
    expect(result.failure?.detail).not.toBe("");
  }

  it("asks <url>/languages", async () => {
    const calls = stubFetch(listReply());

    await languages(config());

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://lt.example/v2/languages");
  });

  it("asks with a GET and sends no body", async () => {
    const calls = stubFetch(listReply());

    await languages(config());

    // fetch sends a GET when no method is given.
    const { method } = calls[0].init;
    expect(method === undefined || method.toUpperCase() === "GET").toBe(true);
    expect(calls[0].init.body).toBeUndefined();
  });

  it("tolerates a server URL ending with slashes", async () => {
    const calls = stubFetch(listReply());

    await languages(config({ url: "https://lt.example/v2///" }));

    expect(calls[0].url).toBe("https://lt.example/v2/languages");
  });

  it("sends no credential: no Authorization header, no username, no apiKey", async () => {
    const calls = stubFetch(listReply());

    await languages(config());

    expect(calls[0].headers.has("Authorization")).toBe(false);
    expect(calls[0].url).not.toContain("username");
    expect(calls[0].url).not.toContain("apiKey");
  });

  it("gives back a real looking list as name, code and longCode", async () => {
    stubFetch(listReply());

    const result = await languages(config());

    expect(result.failure).toBeNull();
    expect(result.languages).toEqual(SERVER_LIST);
  });

  it("gives an entry only the contract fields", async () => {
    stubFetch(
      jsonReply([
        { name: "French", code: "fr", longCode: "fr", extra: "ignored" },
      ]),
    );

    const result = await languages(config());

    expect(Object.keys(result.languages[0]).sort()).toEqual(ENTRY_KEYS);
  });

  it("gives a successful result only the contract fields", async () => {
    stubFetch(listReply());

    const result = await languages(config());

    expect(Object.keys(result).sort()).toEqual(LANGUAGES_KEYS);
  });

  it("takes an empty list as an answer, not a failure", async () => {
    // A server that speaks but knows no language is still reachable, and the picker has to say so
    // rather than blame the address.
    stubFetch(jsonReply([]));

    const result = await languages(config());

    expect(result.languages).toEqual([]);
    expect(result.failure).toBeNull();
  });

  it.each([
    ["no name", { code: "fr", longCode: "fr" }],
    ["no code", { name: "French", longCode: "fr" }],
    ["no longCode", { name: "French", code: "fr" }],
    ["a name that is not a string", { name: 42, code: "fr", longCode: "fr" }],
    [
      "a code that is not a string",
      { name: "French", code: null, longCode: "fr" },
    ],
    [
      "a longCode that is not a string",
      { name: "French", code: "fr", longCode: ["fr"] },
    ],
    ["an empty object", {}],
    ["null", null],
    ["a string", "French"],
    ["a number", 42],
    ["an array", []],
  ])(
    "drops an entry with %s and keeps the usable ones",
    async (_label, entry) => {
      // One unusable row is no reason to leave the picker empty.
      stubFetch(jsonReply([entry, ...SERVER_LIST]));

      const result = await languages(config());

      expect(result.failure).toBeNull();
      expect(result.languages).toEqual(SERVER_LIST);
    },
  );

  it("gives back an empty list, not a failure, when nothing is usable", async () => {
    stubFetch(jsonReply([{}, null, 42, "French", { name: "French" }]));

    const result = await languages(config());

    expect(result.languages).toEqual([]);
    expect(result.failure).toBeNull();
  });

  it.each([
    ["an object wrapping the list", { languages: SERVER_LIST }],
    ["an empty object", {}],
    ["null", "null"],
    ["a string", '"fr"'],
    ["a number", "42"],
    ["a boolean", "true"],
  ])(
    "reports an answer that is not an array (%s) as malformed",
    async (_label, body) => {
      stubFetch(jsonReply(body));

      const result = await languages(config());

      expectNoLanguages(result, "malformed");
    },
  );

  it("reports a 200 answer that is not JSON as malformed", async () => {
    stubFetch(
      textReply("<html><title>Authentication portal</title></html>", 200),
    );

    const result = await languages(config());

    expectNoLanguages(result, "malformed");
  });

  it("reports an empty 200 answer as malformed", async () => {
    stubFetch(textReply("", 200));

    const result = await languages(config());

    expectNoLanguages(result, "malformed");
  });

  it.each([
    [403, "auth"],
    [401, "auth"],
    [429, "quota"],
  ])("reports status %i as %s", async (status, kind) => {
    stubFetch(textReply(`Error ${status}`, status));

    const result = await languages(config());

    expectNoLanguages(result, kind);
    expect(result.failure?.detail).toMatch(new RegExp(String(status)));
  });

  it.each([500, 502, 503, 504])(
    "reports status %i as unreachable, the service is down",
    async (status) => {
      stubFetch(textReply("<html><body>Bad Gateway</body></html>", status));

      const result = await languages(config());

      expectNoLanguages(result, "unreachable");
      expect(result.failure?.detail).toMatch(new RegExp(String(status)));
    },
  );

  it("reports no fifth kind, whatever status refuses", async () => {
    // The kinds are a closed set: the add-on has one sentence per kind and nothing to say
    // about a kind it has never heard of.
    for (const status of [400, 404, 405, 418, 451, 501]) {
      stubFetch(textReply(`Error ${status}`, status));

      const result = await languages(config());

      expect(result.languages).toEqual([]);
      expect(KINDS, `status ${status}`).toContain(result.failure?.kind);
    }
  });

  it("truncates the detail, since the server may answer at great length", async () => {
    stubFetch(textReply(`Error: ${"x".repeat(5000)}`, 400));

    const result = await languages(config());

    expect(result.failure?.detail.length).toBeLessThan(500);
  });

  it("reports an unreachable server as unreachable", async () => {
    stubFetch(() => {
      throw new TypeError("NetworkError when attempting to fetch resource.");
    });

    const result = await languages(config());

    expectNoLanguages(result, "unreachable");
    expect(result.failure?.detail).toMatch(/NetworkError/);
  });

  it("reports a fetch that rejects asynchronously as unreachable", async () => {
    stubFetch(() => Promise.reject(new Error("getaddrinfo ENOTFOUND")));

    const result = await languages(config());

    expectNoLanguages(result, "unreachable");
  });

  it("reports the cause of a network failure in the detail", async () => {
    // A private server behind its own certificate authority is the first thing this list fails
    // on, and the user has to be able to tell which it was.
    stubFetch(() => {
      throw new TypeError("fetch failed", {
        cause: new Error("self-signed certificate in certificate chain"),
      });
    });

    const result = await languages(config());

    expectNoLanguages(result, "unreachable");
    expect(result.failure?.detail).toMatch(/self-signed certificate/);
  });

  it("reports an exceeded timeout as unreachable, and names it", async () => {
    stubFetch(delayedReply(listReply, 5000));

    const result = await languages(config({ timeoutMs: 20 }));

    expectNoLanguages(result, "unreachable");
    expect(result.failure?.detail).toBe("timeout of 20 ms exceeded");
  });

  it("does not throw on an exceeded timeout", async () => {
    stubFetch(delayedReply(listReply, 5000));

    const result = await languages(config({ timeoutMs: 10 }));

    expect(Object.keys(result).sort()).toEqual(LANGUAGES_KEYS);
  });

  it("lets a slow answer within the budget through", async () => {
    stubFetch(delayedReply(listReply, 20));

    const result = await languages(config({ timeoutMs: 1000 }));

    expect(result.failure).toBeNull();
    expect(result.languages).toEqual(SERVER_LIST);
  });

  it("lets a slow answer through with the default budget", async () => {
    stubFetch(delayedReply(listReply, 50));

    const result = await languages(config());

    expect(result.failure).toBeNull();
    expect(result.languages).toEqual(SERVER_LIST);
  });

  it("honours a numeric timeout spelled as a string", async () => {
    stubFetch(delayedReply(listReply, 5000));

    const result = await languages(config({ timeoutMs: untyped("20") }));

    expectNoLanguages(result, "unreachable");
    expect(result.failure?.detail).toBe("timeout of 20 ms exceeded");
  });

  it.each([
    ["zero", 0],
    ["negative", -1],
    ["NaN", Number.NaN],
    ["infinite", Number.POSITIVE_INFINITY],
    ["text", "right now"],
    ["null", null],
    ["object", {}],
  ])(
    "falls back on the default for an absurd timeout (%s)",
    async (_label, timeoutMs) => {
      stubFetch(delayedReply(listReply, 30));

      const result = await languages(config({ timeoutMs: untyped(timeoutMs) }));

      expect(result.failure).toBeNull();
      expect(result.languages).toEqual(SERVER_LIST);
    },
  );

  it("hands fetch an abort signal that is not triggered at the start", async () => {
    const calls = stubFetch(listReply());

    await languages(config());

    const { signal } = calls[0].init;
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(signal?.aborted).toBe(false);
  });

  it("never throws, whatever the answer", async () => {
    const hostile: (() => unknown)[] = [
      () => {
        throw new Error("boom");
      },
      () => Promise.reject(new Error("boom")),
      () => undefined,
      () => null,
      () => ({}),
      () => textReply("", 200),
      () => textReply("not json", 200),
      () => jsonReply({}),
      () => jsonReply([{}]),
      () => textReply("Error: quota", 429),
      () => textReply("Error: auth", 401),
      () => textReply("Error: server", 500),
      () => new Response("[]", { status: 204 }),
      () => ({
        ok: true,
        status: 200,
        text: () => {
          throw new Error("connection dropped while reading");
        },
      }),
    ];

    for (const reply of hostile) {
      stubFetch(reply);

      const result = await languages(config());

      expect(Object.keys(result).sort()).toEqual(LANGUAGES_KEYS);
      expect(Array.isArray(result.languages)).toBe(true);
      if (result.failure !== null) expect(KINDS).toContain(result.failure.kind);
    }
  });

  it("does not throw on a missing configuration", async () => {
    stubFetch(() => listReply());

    for (const broken of [undefined, null, {}, { url: 42 }, { url: "" }]) {
      const result = await languages(untyped(broken));

      expect(Object.keys(result).sort(), JSON.stringify(broken)).toEqual(
        LANGUAGES_KEYS,
      );
    }
  });
});

// An add-on may hand the client a transport of its own, which then carries every request in place
// of fetch. The one here is typed as an add-on writes it, asking for no more than the client sends.
describe("the transport", () => {
  const clean = loadCase("fr-clean.json");

  interface TransportCall {
    url: string;
    init: {
      method?: string;
      headers?: Record<string, string>;
      body?: URLSearchParams;
      signal?: AbortSignal;
    };
  }

  function ownTransport(reply: () => Response) {
    const calls: TransportCall[] = [];
    const transport = async (
      url: string,
      init: {
        method?: string;
        headers?: Record<string, string>;
        body?: URLSearchParams;
        signal?: AbortSignal;
      },
    ): Promise<Response> => {
      calls.push({ url, init });
      return reply();
    };
    return { calls, transport };
  }

  it("carries the request of check, and fetch is not called", async () => {
    const fetched = stubFetch(() => jsonReply(clean.body));
    const { calls, transport } = ownTransport(() => jsonReply(clean.body));

    const result = await check(
      clean.text,
      config({ language: "fr", picky: true }),
      transport,
    );

    expect(fetched).toHaveLength(0);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://lt.example/v2/check");
    expect(calls[0].init.method).toBe("POST");
    expect(calls[0].init.headers).toEqual({
      "Content-Type": "application/x-www-form-urlencoded",
    });
    expect(calls[0].init.body?.get("text")).toBe(clean.text);
    expect(calls[0].init.body?.get("level")).toBe("picky");
    expect(calls[0].init.signal).toBeInstanceOf(AbortSignal);
    expect(result.failure).toBeNull();
    expect(result.detectedLanguage).toBe("fr");
  });

  it("carries the request of languages, and fetch is not called", async () => {
    const french = { name: "French", code: "fr", longCode: "fr" };
    const fetched = stubFetch(() => jsonReply([]));
    const { calls, transport } = ownTransport(() => jsonReply([french]));

    const result = await languages(config(), transport);

    expect(fetched).toHaveLength(0);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://lt.example/v2/languages");
    expect(calls[0].init.signal).toBeInstanceOf(AbortSignal);
    expect(result.failure).toBeNull();
    expect(result.languages).toEqual([french]);
  });

  it("reports an environment without a global fetch as unreachable, and never throws", async () => {
    // Removed rather than set to undefined: reading a global that does not exist throws, where an
    // undefined one only fails the call.
    const real = Object.getOwnPropertyDescriptor(globalThis, "fetch");
    Reflect.deleteProperty(globalThis, "fetch");
    try {
      expect("fetch" in globalThis).toBe(false);

      const result = await check("Bonjour.", config());
      const listed = await languages(config());

      expectSilentFailure(result, "unreachable");
      expect(listed.languages).toEqual([]);
      expect(listed.failure?.kind).toBe("unreachable");
    } finally {
      if (real !== undefined) Object.defineProperty(globalThis, "fetch", real);
    }
  });
});

// The suites above replace fetch, so they do not prove the request goes over the wire as shaped.
// These do, and they need the network, hence off by default:
//
//   LT_LIVE=1 npx vitest run src/languagetool.test.ts
//
// The development server sits under home.arpa behind a private authority, which fetch verifies
// like any other: Node trusts it once given its certificate through NODE_EXTRA_CA_CERTS.
describe.skipIf(process.env.LT_LIVE !== "1")(
  "check against a real server",
  () => {
    const url = process.env.LT_SERVER ?? fixtures.server;

    it.each(
      fixtures.cases
        .filter((entry) => entry.file.endsWith(".json"))
        .map((entry) => entry.file),
    )("answers %s as it was captured", async (file) => {
      const fixture = loadAnswer(file);

      const result = await check(fixture.text, {
        url,
        language: fixture.params.language,
      });

      expect(result.failure).toBeNull();
      expect(result.detectedLanguage).toBe(
        fixture.json.language.detectedLanguage.code,
      );
      expect(
        result.matches.map((match) => [
          match.offset,
          match.length,
          match.ruleId,
        ]),
      ).toEqual(
        fixture.json.matches.map((match) => [
          match.offset,
          match.length,
          match.rule.id,
        ]),
      );
    });

    it("accepts every optional parameter at once", async () => {
      const result = await check("Je voudrais un cafe.", {
        url,
        language: "auto",
        motherTongue: "fr",
        preferredVariants: ["fr-FR", "en-US"],
        picky: true,
      });

      // What this proves is that the server takes the whole set instead of answering 400.
      expect(result.failure).toBeNull();
    });

    it("reports a nonexistent host as unreachable", async () => {
      const result = await check("Bonjour.", {
        url: "https://nonexistent.host.invalid/v2",
      });

      expect(result.failure?.kind).toBe("unreachable");
      expect(result.failure?.detail).toMatch(/ENOTFOUND|EAI_AGAIN/);
    });

    it("abandons the connection after a timeout of one millisecond", async () => {
      // The fetch stand-in cannot prove the signal acts on a real socket. One millisecond is below
      // the smallest round trip.
      const result = await check("Il a manger une pomme.", {
        url,
        language: "fr",
        timeoutMs: 1,
      });

      expect(result.failure?.kind).toBe("unreachable");
      expect(result.failure?.detail).toBe("timeout of 1 ms exceeded");
    });
  },
);
