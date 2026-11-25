// SPDX-License-Identifier: LGPL-3.0-or-later
// Copyright (C) 2026 Adrien Kara

import { describe, expect, it } from "vitest";
import { untyped } from "../test/helpers.js";
import {
  addressProblem,
  CHECK_SETTINGS,
  DEFAULTS,
  DETECT_LANGUAGE,
  MAX_IDLE_SECONDS,
  MIN_IDLE_SECONDS,
  normalize,
  type Settings,
  UNDERLINES,
} from "./settings.js";

// A settings store hands over whatever was written into it, by the add-on's settings page, by hand,
// or by an older version of the add-on. A shape nobody meant to store is the ordinary case here.

const SETTINGS_KEYS = [
  "idleSeconds",
  "language",
  "motherTongue",
  "picky",
  "preferredVariants",
  "underline",
  "url",
];

/** Settings as a careful user writes them, every field usable. */
const GOOD: Settings = {
  url: "https://lt.example/v2",
  language: "auto",
  motherTongue: "fr",
  preferredVariants: ["fr-FR", "en-US"],
  picky: true,
  underline: "thick",
  idleSeconds: 3,
};

// The array holds a plausible address on purpose: coerced to a string it would parse as a URL, so
// a field read without a type check would let it through.
const NOT_STRINGS: [string, unknown][] = [
  ["undefined", undefined],
  ["null", null],
  ["a number", 42],
  ["a boolean", true],
  ["an object", {}],
  ["an array", ["https://lt.example/v2"]],
];

/** Strings that carry no value, which is not the same as carrying none. */
const BLANKS: [string, unknown][] = [
  ["an empty string", ""],
  ["spaces only", "   "],
  ["a tab and a line break", "\t\n"],
];

// The numeric string is there on purpose: coerced, it would pass for the wait that was meant, so a
// field read without a type check would let it through.
const NOT_NUMBERS: [string, unknown][] = [
  ["undefined", undefined],
  ["null", null],
  ["not a number", Number.NaN],
  ["infinity", Number.POSITIVE_INFINITY],
  ["minus infinity", Number.NEGATIVE_INFINITY],
  ["a numeric string", "1.5"],
  ["an empty string", ""],
  ["a boolean", true],
  ["an object", {}],
  ["an array", [1.5]],
];

// A comma list in a string is the likely mistake, and a string read as a list would send its
// characters one by one.
const NOT_LISTS: [string, unknown][] = [
  ["null", null],
  ["a number", 42],
  ["a boolean", true],
  ["an object", {}],
  ["an empty string", ""],
  ["a comma-separated string", "fr-FR,en-US"],
];

describe("DEFAULTS", () => {
  it("carries the seven settings", () => {
    expect(Object.keys(DEFAULTS).sort()).toEqual(SETTINGS_KEYS);
  });

  it("leaves the language to the server", () => {
    expect(DEFAULTS.language).toBe(DETECT_LANGUAGE);
  });
});

describe("CHECK_SETTINGS", () => {
  // A host starts its own work over on the same settings a session starts over on, such as the
  // checks of a selection, so both read this one list.
  it("names every setting a check is built on", () => {
    expect([...CHECK_SETTINGS].sort()).toEqual([
      "idleSeconds",
      "language",
      "motherTongue",
      "picky",
      "preferredVariants",
      "url",
    ]);
  });

  it("leaves out the thickness of the mark, which only the host draws with", () => {
    expect(CHECK_SETTINGS).not.toContain("underline");
  });

  it("names only settings there are", () => {
    for (const key of CHECK_SETTINGS)
      expect(Object.keys(DEFAULTS)).toContain(key);
  });
});

describe("normalize, the whole", () => {
  it("gives the defaults back for nothing", () => {
    expect(normalize(undefined)).toEqual(DEFAULTS);
    expect(normalize(null)).toEqual(DEFAULTS);
  });

  it("never hands out DEFAULTS itself, nor one of its lists", () => {
    // A result sharing the defaults object would let one caller's edit change what every later call
    // returns.
    const settings = normalize(undefined);

    expect(settings).not.toBe(DEFAULTS);
    expect(settings.preferredVariants).not.toBe(DEFAULTS.preferredVariants);
  });

  it("gives complete settings back as they were given", () => {
    expect(normalize(GOOD)).toEqual(GOOD);
  });

  it.each(SETTINGS_KEYS)(
    "gives a missing %s its default, the other fields standing",
    (key) => {
      const raw: Record<string, unknown> = { ...GOOD };
      delete raw[key];

      expect(normalize(raw)).toEqual({
        ...GOOD,
        [key]: DEFAULTS[key as keyof Settings],
      });
    },
  );

  it("does not touch what it is given", () => {
    const raw = {
      url: "  https://lt.example/v2//  ",
      language: " auto ",
      motherTongue: " fr ",
      preferredVariants: [" fr-FR ", "fr-FR", ""],
      picky: "true",
      underline: "  thick  ",
      idleSeconds: "90",
    };
    const before = structuredClone(raw);

    normalize(raw);

    expect(raw).toEqual(before);
  });

  it("hands out fresh lists, not the ones it was given", () => {
    // The caller may keep the object it read, and a shared list would carry its later edits into
    // settings already in use.
    const preferredVariants = ["fr-FR"];

    const settings = normalize({ ...GOOD, preferredVariants });

    expect(settings.preferredVariants).not.toBe(preferredVariants);
    expect(settings.preferredVariants).toEqual(["fr-FR"]);
  });

  it("gives equal but separate results for two calls on the same input", () => {
    const first = normalize(GOOD);
    const second = normalize(GOOD);

    expect(first).toEqual(second);
    expect(first).not.toBe(second);
    expect(first.preferredVariants).not.toBe(second.preferredVariants);
  });

  it.each([
    ["complete settings", GOOD],
    ["nothing", undefined],
    ["null", null],
    ["an empty object", {}],
    ["a number", 42],
    ["a string", "https://lt.example/v2"],
    ["a boolean", true],
    ["an array", []],
    ["a function", () => "https://lt.example/v2"],
    [
      "every field wrong",
      {
        url: 1,
        language: 2,
        motherTongue: 3,
        preferredVariants: 4,
        picky: 5,
        underline: 6,
        idleSeconds: "7",
      },
    ],
  ])("gives the seven keys and nothing else for %s", (_label, raw) => {
    const settings = normalize(raw);

    expect(typeof settings).toBe("object");
    expect(settings).not.toBeNull();
    expect(Object.keys(settings).sort()).toEqual(SETTINGS_KEYS);
  });

  it("does not carry an unknown field over", () => {
    // A settings object that forwards whatever it was handed would pass credentials on the day one
    // appears in the file.
    const settings = normalize({
      ...GOOD,
      username: "someone@example.org",
      apiKey: "a-key",
      timeoutMs: 5000,
    });

    expect(Object.keys(settings).sort()).toEqual(SETTINGS_KEYS);
    expect("username" in settings).toBe(false);
    expect("apiKey" in settings).toBe(false);
  });

  it("never throws, whatever it is handed", () => {
    const hostile: unknown[] = [
      undefined,
      null,
      0,
      1,
      Number.NaN,
      "",
      "settings",
      true,
      false,
      [],
      {},
      () => undefined,
      new Date(),
      new Map(),
      Symbol("settings"),
      {
        url: {},
        language: [],
        motherTongue: 0,
        preferredVariants: "fr-FR",
        picky: "yes",
      },
      {
        preferredVariants: [Symbol("fr"), () => "fr"],
      },
      { underline: 3, idleSeconds: "1.5" },
      { underline: Symbol("thin"), idleSeconds: Symbol("wait") },
    ];

    for (const raw of hostile) {
      expect(Object.keys(normalize(raw)).sort(), String(raw)).toEqual(
        SETTINGS_KEYS,
      );
    }
  });
});

describe("normalize, the address", () => {
  it.each([...NOT_STRINGS, ...BLANKS])(
    "gives the empty address for a url that is %s",
    (_label, url) => {
      expect(normalize({ ...GOOD, url }).url).toBe("");
    },
  );

  // Trimmed first, cut afterwards: cutting first would leave the slash of "  https://lt.example/v2/  "
  // in place, since the string does not end on it, and every request would go to a doubled slash.
  it.each([
    ["one trailing slash", "https://lt.example/v2/", "https://lt.example/v2"],
    [
      "several trailing slashes",
      "https://lt.example/v2///",
      "https://lt.example/v2",
    ],
    ["a host and one slash", "https://lt.example/", "https://lt.example"],
    [
      "surrounding spaces",
      "  https://lt.example/v2  ",
      "https://lt.example/v2",
    ],
    [
      "spaces and a trailing slash",
      "  https://lt.example/v2/  ",
      "https://lt.example/v2",
    ],
    [
      "a tab and a line break",
      "\thttps://lt.example/v2/\n",
      "https://lt.example/v2",
    ],
    ["nothing but slashes", "///", ""],
    [
      "a doubled slash in the middle",
      "https://lt.example//v2",
      "https://lt.example//v2",
    ],
    ["nothing to change", "https://lt.example/v2", "https://lt.example/v2"],
  ])("keeps a url with %s as %j", (_label, url, expected) => {
    expect(normalize({ ...GOOD, url }).url).toBe(expected);
  });
});

describe("normalize, the language and the mother tongue", () => {
  it.each([...NOT_STRINGS, ...BLANKS])(
    "falls back to auto for a language that is %s",
    (_label, language) => {
      expect(normalize({ ...GOOD, language }).language).toBe("auto");
    },
  );

  it("trims a language and keeps its case", () => {
    // The server knows "en-US", not "en-us", so nothing here may lower the case.
    expect(normalize({ ...GOOD, language: "  en-US  " }).language).toBe(
      "en-US",
    );
  });

  it.each([...NOT_STRINGS, ...BLANKS])(
    "empties a motherTongue that is %s",
    (_label, motherTongue) => {
      expect(normalize({ ...GOOD, motherTongue }).motherTongue).toBe("");
    },
  );

  it("trims a motherTongue and keeps its case", () => {
    expect(normalize({ ...GOOD, motherTongue: " en-GB " }).motherTongue).toBe(
      "en-GB",
    );
  });
});

describe("normalize, picky", () => {
  it.each([
    ["undefined", undefined],
    ["null", null],
    ["one", 1],
    ["zero", 0],
    ["the string true", "true"],
    ["the string false", "false"],
    ["an empty string", ""],
    ["an object", {}],
    ["an array", [true]],
  ])("turns a picky that is %s into false", (_label, picky) => {
    // "false" read as truthy would turn picky mode on for someone who turned it off.
    expect(normalize({ ...GOOD, picky }).picky).toBe(false);
  });

  it("keeps true and false as they are", () => {
    expect(normalize({ ...GOOD, picky: true }).picky).toBe(true);
    expect(normalize({ ...GOOD, picky: false }).picky).toBe(false);
  });
});

describe("normalize, the preferred variants", () => {
  it.each([["undefined", undefined], ...NOT_LISTS])(
    "turns preferredVariants that are %s into an empty list",
    (_label, preferredVariants) => {
      expect(
        normalize({ ...GOOD, preferredVariants }).preferredVariants,
      ).toEqual([]);
    },
  );

  it("keeps an empty list empty", () => {
    expect(
      normalize({ ...GOOD, preferredVariants: [] }).preferredVariants,
    ).toEqual([]);
  });

  it("keeps the order they were given", () => {
    // The order is the order of preference, so sorting it would change what is asked for.
    const settings = normalize({
      ...GOOD,
      preferredVariants: ["en-US", "de-DE", "fr-FR"],
    });

    expect(settings.preferredVariants).toEqual(["en-US", "de-DE", "fr-FR"]);
  });

  it("drops the duplicates and keeps the first position", () => {
    const settings = normalize({
      ...GOOD,
      preferredVariants: ["fr-FR", "en-US", "fr-FR", "de-DE", "en-US"],
    });

    expect(settings.preferredVariants).toEqual(["fr-FR", "en-US", "de-DE"]);
  });

  it("trims before counting the duplicates", () => {
    // Trimming afterwards would keep " fr-FR " and "fr-FR" as two variants, and the same one would
    // be asked for twice.
    const settings = normalize({
      ...GOOD,
      preferredVariants: [" fr-FR ", "fr-FR", "\ten-US\n"],
    });

    expect(settings.preferredVariants).toEqual(["fr-FR", "en-US"]);
  });

  it("drops what is no usable variant", () => {
    const settings = normalize({
      ...GOOD,
      preferredVariants: [
        "fr-FR",
        "",
        "   ",
        null,
        42,
        true,
        {},
        [],
        undefined,
        "en-US",
      ],
    });

    expect(settings.preferredVariants).toEqual(["fr-FR", "en-US"]);
  });

  it("gives an empty list when nothing is usable", () => {
    const settings = normalize({
      ...GOOD,
      preferredVariants: ["", "   ", null, 42, true, {}, [], undefined],
    });

    expect(settings.preferredVariants).toEqual([]);
  });
});

// The rule this module exists for. The server answers a 400 when preferredVariants comes with an
// explicit language, and a check that ends on a 400 reports nothing at all, so the pair must not be
// representable.
describe("normalize, the variants against an imposed language", () => {
  it("keeps the variants with the language auto, the one case the server takes", () => {
    const settings = normalize({
      ...GOOD,
      language: "auto",
      preferredVariants: ["fr-FR"],
    });

    expect(settings.language).toBe("auto");
    expect(settings.preferredVariants).toEqual(["fr-FR"]);
  });

  const EXPLICIT = ["fr", "fr-FR", "en-US", "de-DE", "pt-BR", "zz-ZZ"];

  it.each(EXPLICIT)(
    "drops the variants with the explicit language %s",
    (language) => {
      const settings = normalize({
        ...GOOD,
        language,
        preferredVariants: ["fr-FR", "en-US"],
      });

      expect(settings.language).toBe(language);
      expect(settings.preferredVariants).toEqual([]);
    },
  );

  it("keeps the variants with auto spelled with spaces around it", () => {
    // The comparison is made on the trimmed language, or " auto " would lose variants the server
    // would have accepted.
    const settings = normalize({
      ...GOOD,
      language: " auto ",
      preferredVariants: ["fr-FR"],
    });

    expect(settings.language).toBe("auto");
    expect(settings.preferredVariants).toEqual(["fr-FR"]);
  });

  it("drops the variants with an explicit code spelled with spaces around it", () => {
    const settings = normalize({
      ...GOOD,
      language: "  fr  ",
      preferredVariants: ["fr-FR"],
    });

    expect(settings.language).toBe("fr");
    expect(settings.preferredVariants).toEqual([]);
  });

  it("takes AUTO for an explicit language, and drops the variants", () => {
    // "auto" is a keyword of the server's API, not a word, so the comparison is exact.
    const settings = normalize({
      ...GOOD,
      language: "AUTO",
      preferredVariants: ["fr-FR"],
    });

    expect(settings.language).toBe("AUTO");
    expect(settings.preferredVariants).toEqual([]);
  });

  // The rule applies to the language that will be sent, not to the raw value: a language that fell
  // back to auto is sent as auto, and the server has no reason to refuse the variants with it.
  // Dropping them there would lose one setting to a mistake in another.
  it.each([...NOT_STRINGS, ...BLANKS])(
    "keeps the variants when a language that is %s falls back to auto",
    (_label, language) => {
      const settings = normalize({
        ...GOOD,
        language,
        preferredVariants: ["fr-FR", "en-US"],
      });

      expect(settings.language).toBe("auto");
      expect(settings.preferredVariants).toEqual(["fr-FR", "en-US"]);
    },
  );
});

describe("normalize, the underline", () => {
  it("has a default among the levels offered", () => {
    expect(UNDERLINES).toContain(DEFAULTS.underline);
  });

  it.each(UNDERLINES)("keeps the level %s as it is", (underline) => {
    expect(normalize({ ...GOOD, underline }).underline).toBe(underline);
  });

  it.each([
    ...NOT_STRINGS,
    ...BLANKS,
    ["an unknown level", "medium"],
    ["a capitalised level", "Thin"],
    ["an upper case level", "THICK"],
    ["a level in a list", ["thin"]],
  ])(
    "gives the default level for an underline that is %s",
    (_label, underline) => {
      // A level is a name, not a word, so another spelling names no level.
      expect(normalize({ ...GOOD, underline }).underline).toBe(
        DEFAULTS.underline,
      );
    },
  );

  it("keeps a level through the spaces around it", () => {
    expect(normalize({ ...GOOD, underline: "  thick  " }).underline).toBe(
      "thick",
    );
  });
});

describe("normalize, the wait", () => {
  it("has a default inside the bounds", () => {
    expect(DEFAULTS.idleSeconds).toBeGreaterThanOrEqual(MIN_IDLE_SECONDS);
    expect(DEFAULTS.idleSeconds).toBeLessThanOrEqual(MAX_IDLE_SECONDS);
  });

  it.each([0.5, 0.75, 1, 1.5, 2.25, 12.3, 59.9, 60])(
    "keeps an idleSeconds of %d as it is",
    (idleSeconds) => {
      // Seconds are stored and not milliseconds, so the value is the one that was typed, fractions
      // included.
      expect(normalize({ ...GOOD, idleSeconds }).idleSeconds).toBe(idleSeconds);
    },
  );

  it("keeps both bounds exactly", () => {
    expect(
      normalize({ ...GOOD, idleSeconds: MIN_IDLE_SECONDS }).idleSeconds,
    ).toBe(MIN_IDLE_SECONDS);
    expect(
      normalize({ ...GOOD, idleSeconds: MAX_IDLE_SECONDS }).idleSeconds,
    ).toBe(MAX_IDLE_SECONDS);
  });

  // A wait out of range is brought back to the nearest bound and not replaced by the default: a
  // hand edited file or an older version still says which end was wanted.
  it.each([
    ["just under the minimum", 0.49],
    ["a tenth of a second", 0.1],
    ["zero", 0],
    ["a negative wait", -5],
    ["a wait no keyboard could reach", -1e9],
  ])("clamps an idleSeconds %s to the minimum", (_label, idleSeconds) => {
    expect(normalize({ ...GOOD, idleSeconds }).idleSeconds).toBe(
      MIN_IDLE_SECONDS,
    );
  });

  it.each([
    ["just over the maximum", 60.01],
    ["a minute and a half", 90],
    ["an hour", 3600],
    ["the largest number there is", Number.MAX_VALUE],
  ])("clamps an idleSeconds %s to the maximum", (_label, idleSeconds) => {
    expect(normalize({ ...GOOD, idleSeconds }).idleSeconds).toBe(
      MAX_IDLE_SECONDS,
    );
  });

  it.each(NOT_NUMBERS)(
    "gives the default wait for an idleSeconds that is %s",
    (_label, idleSeconds) => {
      // A wait of NaN would either check on every keystroke or never check at all.
      expect(normalize({ ...GOOD, idleSeconds }).idleSeconds).toBe(
        DEFAULTS.idleSeconds,
      );
    },
  );
});

describe("addressProblem", () => {
  it("raises nothing for usable settings", () => {
    expect(addressProblem(normalize(GOOD))).toBeNull();
  });

  it.each([
    ["https and a path", "https://lt.example/v2"],
    ["https and no path", "https://lt.example"],
    ["http and a port", "http://localhost:8081/v2"],
    ["http on a plain host", "http://lt.example"],
    ["a query", "https://lt.example/v2?lang=fr"],
  ])("raises nothing for an address with %s", (_label, url) => {
    expect(addressProblem(normalize({ ...GOOD, url }))).toBeNull();
  });

  // One fault, one problem. An address is empty, or it does not parse, or its scheme is one nothing
  // can be fetched over, and telling someone their address is both empty and unparsable helps
  // nobody fix it.
  it.each([
    ["an address that is empty", "", "missing"],
    ["an address that is nothing but spaces", "   ", "missing"],
    ["an address that does not parse", "not a url", "invalid"],
    ["a host without a scheme", "lt.example/v2", "invalid"],
    ["a scheme-relative address", "//lt.example/v2", "invalid"],
    ["a host and a port without a scheme", "localhost:8081", "notHttp"],
    ["an ftp address", "ftp://lt.example/v2", "notHttp"],
    ["a file address", "file:///tmp", "notHttp"],
    ["a data address", "data:text/plain,hello", "notHttp"],
    ["a javascript address", "javascript:alert(1)", "notHttp"],
  ])("reports %s as one problem", (_label, url, problem) => {
    expect(addressProblem(normalize({ ...GOOD, url }))).toBe(problem);
  });

  it("reports a missing address for an add-on nobody configured", () => {
    // The state on first install, and the one an add-on explains to the writer.
    expect(addressProblem(DEFAULTS)).toBe("missing");
  });

  it("judges nothing but the address", () => {
    // A language the server does not know is the server's business to answer, not a reason to
    // refuse to check at all.
    const settings: Settings = {
      url: "https://lt.example/v2",
      language: "zz-ZZ",
      motherTongue: "zz-ZZ",
      preferredVariants: [],
      picky: false,
      underline: "thick",
      idleSeconds: 60,
    };

    expect(addressProblem(settings)).toBeNull();
  });

  it("never throws, whatever it is handed", () => {
    const hostile: unknown[] = [
      undefined,
      null,
      0,
      "",
      "https://lt.example/v2",
      true,
      [],
      {},
      () => undefined,
      { url: 42 },
      { url: null },
      { url: {} },
      { url: ["https://lt.example/v2"] },
    ];

    for (const settings of hostile) {
      const problem = addressProblem(untyped(settings));

      expect(
        ["missing", "invalid", "notHttp", null],
        String(settings),
      ).toContain(problem);
    }
  });
});
