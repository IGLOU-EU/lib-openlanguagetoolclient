// SPDX-License-Identifier: LGPL-3.0-or-later
// Copyright (C) 2026 Adrien Kara

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  answering,
  answerOf,
  clock,
  escapes,
  loadAnswer,
  type Respond,
  recorder,
  refusal,
  settle,
  untyped,
} from "../test/helpers.js";
import { readingOf } from "./blocks.js";
import type { Correction, Picture, Replacement } from "./document-check.js";
import type { Host, Status } from "./host.js";
import { createSession } from "./session.js";
import { type AddressProblem, DETECT_LANGUAGE, normalize } from "./settings.js";

// A session is the life of one document's check as the add-on sees it. The host is a fake that keeps
// the name of every member called, in order, so what reaches an add-on is proved and not assumed:
// which member, when, and with what. The server is the recorder of the other suites, and the clock a
// pair of fakes the test fires by hand, so no test waits.

const SERVER = "https://lt.example/v2";

const errors = loadAnswer("fr-errors.json");
const clean = loadAnswer("fr-clean.json");

/** The settings as a store holds them, French set, so a pass never has to learn a language. */
const STORED = { url: SERVER, language: "fr" };

/** Each problem an address can have, and stored settings that have it. */
const PROBLEMS: [AddressProblem, unknown][] = [
  ["missing", { language: "fr" }],
  ["invalid", { url: "lt.example/v2", language: "fr" }],
  ["notHttp", { url: "ftp://lt.example/v2", language: "fr" }],
];

/** The status of a session under STORED that has done nothing yet, overridden case by case. */
function statusOf(overrides: Partial<Status> = {}): Status {
  return {
    problem: null,
    activity: "owed",
    failure: null,
    language: "fr",
    ...overrides,
  };
}

/** The text once a replacement was written into it. */
function replaced(
  text: string,
  { offset, length, value }: Replacement,
): string {
  return `${text.slice(0, offset)}${value}${text.slice(offset + length)}`;
}

interface Shown {
  picture: Picture;
  status: Status;
}

type Write = (replacement: Replacement) => Promise<boolean>;

interface Setup {
  text?: string;
  stored?: unknown;
  respond?: Respond;
  forced?: string | null;
}

/**
 * A session over a page in markdown whose text and stored settings the test changes, as a writer and
 * a settings store would. The host writes a correction as an editor does, unless told otherwise.
 */
function setup({
  text = errors.text,
  stored = STORED,
  respond,
  forced,
}: Setup = {}) {
  const page = { text, stored };
  const server = recorder(respond);
  const calls: (keyof Host)[] = [];
  const shown: Shown[] = [];
  const reported: Status[] = [];
  const written: Replacement[] = [];
  let writing: Write = async (replacement) => {
    page.text = replaced(page.text, replacement);
    return true;
  };

  const host: Host = {
    read() {
      calls.push("read");
      return readingOf(page.text, "markdown");
    },
    check(sent, config) {
      calls.push("check");
      return server.check(sent, config);
    },
    settings() {
      calls.push("settings");
      return page.stored;
    },
    show(picture, status) {
      calls.push("show");
      shown.push({ picture, status });
    },
    report(status) {
      calls.push("report");
      reported.push(status);
    },
    write(replacement) {
      calls.push("write");
      written.push(replacement);
      return writing(replacement);
    },
  };

  const timers = clock();
  const session = createSession(host, { forced, timers });
  return {
    page,
    server,
    calls,
    shown,
    reported,
    written,
    timers,
    session,
    writeWith(next: Write): void {
      writing = next;
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("Host", () => {
  it("holds every member as required, so an add-on that lacks one does not compile", () => {
    // Proved by the type check of the suites: one optional member and this line no longer compiles.
    const required: Host extends Required<Host> ? true : false = true;

    expect(required).toBe(true);
  });
});

describe("createSession", () => {
  it("reads the settings and nothing else, sends nothing, and owes a pass", () => {
    const { calls, server, timers, session } = setup();

    // A host often keeps its session in a variable its own members read, and a call made while the
    // session is being built would find it unset.
    expect(calls).toEqual(["settings"]);
    expect(server.calls).toEqual([]);
    expect(timers.armed).toEqual([]);
    expect(session.status()).toEqual(statusOf());
  });

  it.each(PROBLEMS)(
    "reads the problem of an address that is %s",
    (problem, stored) => {
      const { calls, session } = setup({ stored });

      expect(calls).toEqual(["settings"]);
      expect(session.status()).toEqual(statusOf({ problem }));
    },
  );

  it("runs on the timers of the environment when no clock is brought", () => {
    vi.useFakeTimers();
    const server = recorder(answering("fr-errors.json"));
    const session = createSession({
      read: () => readingOf(errors.text, "markdown"),
      check: server.check,
      settings: () => STORED,
      show: () => {},
      report: () => {},
      write: async () => false,
    });

    session.edited();

    expect(vi.getTimerCount()).toBe(1);

    vi.advanceTimersByTime(1499);

    expect(server.calls).toEqual([]);

    vi.advanceTimersByTime(1);

    expect(server.calls).toHaveLength(1);
  });
});

describe("checkNow", () => {
  it("sends at once, reports checking, then shows the picture as done", async () => {
    const { calls, server, reported, shown, session } = setup({
      respond: answering("fr-errors.json"),
    });

    session.checkNow();

    expect(server.requests()).toEqual([[errors.text, "fr"]]);
    expect(reported).toEqual([statusOf({ activity: "checking" })]);
    expect(shown).toEqual([]);

    await settle();

    expect(shown).toHaveLength(1);
    expect(shown[0].status).toEqual(statusOf({ activity: "done" }));
    expect(shown[0].picture.mistakes.map((mistake) => mistake.text)).toEqual([
      "cafe",
      "manger",
    ]);
    // How often the text is read is the check's business, the order of the rest is the contract's.
    expect(calls.filter((member) => member !== "read")).toEqual([
      "settings",
      "check",
      "report",
      "show",
    ]);
  });
});

describe("edited", () => {
  it("sends nothing before the quiet delay, then makes a pass", async () => {
    const { server, reported, shown, timers, session } = setup({
      respond: answering("fr-errors.json"),
    });

    session.edited();
    await settle();

    expect(server.calls).toEqual([]);
    expect(reported).toEqual([statusOf({ activity: "checking" })]);
    expect(shown).toEqual([]);

    timers.fire();
    await settle();

    expect(server.requests()).toEqual([[errors.text, "fr"]]);
    expect(shown.map((entry) => entry.status)).toEqual([
      statusOf({ activity: "done" }),
    ]);
  });

  it("makes a single pass of several keystrokes", async () => {
    const { server, timers, session } = setup({
      respond: answering("fr-errors.json"),
    });

    session.edited();
    session.edited();
    session.edited();

    expect(
      timers.armed.map((_timer, index) => timers.cancelled(index)),
    ).toEqual([true, true, false]);

    timers.fire();
    await settle();

    expect(server.calls).toHaveLength(1);
  });

  it.each([
    [2, 2000],
    [0.1, 500],
    ["3", 1500],
  ])(
    "waits for idleSeconds stored as %j as %i milliseconds",
    (idleSeconds, ms) => {
      const { timers, session } = setup({
        stored: { ...STORED, idleSeconds },
      });

      session.edited();

      expect(timers.delays()).toEqual([ms]);
    },
  );
});

describe("an address that cannot be used", () => {
  it.each(PROBLEMS)(
    "keeps everything from the server and the host while it is %s",
    async (problem, stored) => {
      const { calls, server, timers, session } = setup({
        stored,
        respond: answering("fr-errors.json"),
      });

      session.edited();
      session.checkNow();
      session.forceLanguage("en-US");
      await settle();

      expect(calls).toEqual(["settings"]);
      expect(server.calls).toEqual([]);
      expect(timers.armed).toEqual([]);
      // The language is held all the same, for the pass that goes once the address is fixed.
      expect(session.forcedLanguage()).toBe("en-US");
      expect(session.status()).toEqual(
        statusOf({ problem, language: "en-US" }),
      );
    },
  );
});

describe("a pass", () => {
  it("shows a failed pass with its kind, and goes again on the next one", async () => {
    const { server, reported, shown, session } = setup({
      text: clean.text,
      respond: () => refusal("auth", "HTTP 403"),
    });
    const failure = { kind: "auth" as const, detail: "HTTP 403" };

    session.checkNow();
    await settle();

    expect(shown.map((entry) => entry.status)).toEqual([
      statusOf({ activity: "failed", failure }),
    ]);

    server.answerWith(answering("fr-clean.json"));
    session.checkNow();

    // The failure stays known while the next pass runs, and the activity says it is not current.
    expect(reported.at(-1)).toEqual(
      statusOf({ activity: "checking", failure }),
    );

    await settle();

    expect(server.requests()).toEqual([
      [clean.text, "fr"],
      [clean.text, "fr"],
    ]);
    expect(shown.at(-1)?.status).toEqual(statusOf({ activity: "done" }));
  });

  it("shows a check that rejects as an unreachable server, and throws nothing", async () => {
    const escaped = escapes();
    const { server, shown, session } = setup({ text: clean.text });

    session.checkNow();
    await settle();
    server.calls[0].refuse(new Error("socket hang up"));
    await settle();

    expect(shown.map((entry) => entry.status)).toEqual([
      statusOf({
        activity: "failed",
        failure: { kind: "unreachable", detail: "Error: socket hang up" },
      }),
    ]);
    expect(escaped).toEqual([]);
  });
});

describe("forceLanguage", () => {
  it("sends at once under the code, and holds it", () => {
    const { server, reported, session } = setup({
      stored: { url: SERVER },
      respond: answering("fr-clean.json"),
    });

    session.forceLanguage("en-US");

    expect(server.requests()).toEqual([[errors.text, "en-US"]]);
    expect(reported).toEqual([
      statusOf({ activity: "checking", language: "en-US" }),
    ]);
    expect(session.forcedLanguage()).toBe("en-US");
    expect(session.status().language).toBe("en-US");
  });

  it("hands the language back to the detection with null", () => {
    const { server, session } = setup({
      stored: { url: SERVER },
      forced: "de-DE",
      respond: answering("fr-clean.json"),
    });

    session.forceLanguage(null);

    expect(server.requests()).toEqual([[errors.text, DETECT_LANGUAGE]]);
    expect(session.forcedLanguage()).toBeNull();
    expect(session.status().language).toBeNull();
  });

  it("holds a language forced before the session, from its creation", () => {
    const { calls, server, session } = setup({
      forced: "de-DE",
      respond: answering("fr-clean.json"),
    });

    expect(session.forcedLanguage()).toBe("de-DE");
    expect(session.status().language).toBe("de-DE");
    expect(calls).toEqual(["settings"]);

    session.checkNow();

    expect(server.requests()).toEqual([[errors.text, "de-DE"]]);
  });

  it.each([
    ["an empty code", ""],
    ["the detection's own word", DETECT_LANGUAGE],
  ])("answers what the check holds of %s: nothing forced", (_label, code) => {
    const { session } = setup({ forced: "de-DE" });

    session.forceLanguage(code);

    expect(session.forcedLanguage()).toBeNull();
  });
});

describe("apply", () => {
  const before = `Bonjour.\n\n${errors.text}`;
  const at = before.indexOf("cafe");
  // One of the server's own replacements, one character longer than the word.
  const correction = {
    offset: at,
    length: 4,
    expected: "cafe",
    value: "cafés",
  };
  const replacement = { offset: at, length: 4, value: "cafés" };

  /** A session whose first pass has shown the mistakes of `before`. */
  async function checked(stored: unknown = STORED) {
    const context = setup({
      text: before,
      stored,
      respond: answering("fr-errors.json"),
    });
    context.session.checkNow();
    await settle();
    return context;
  }

  // A correction often arrives as the argument of a command or in a message, typed by nobody.
  it.each([
    ["a value that is no string", { ...correction, value: 42 }],
    ["no expected text", replacement],
    ["null", null],
  ])(
    "answers false to %s, without reading or writing the text",
    async (_label, value) => {
      const { calls, written, session } = await checked();
      const count = calls.length;

      expect(await session.apply(untyped<Correction>(value))).toBe(false);
      expect(calls.slice(count)).toEqual([]);
      expect(written).toEqual([]);
    },
  );

  it("writes nothing once the text no longer holds what the correction replaces", async () => {
    const { page, written, shown, session } = await checked();

    page.text = `Hier. ${before}`;

    expect(await session.apply(correction)).toBe(false);
    expect(written).toEqual([]);
    expect(shown).toHaveLength(1);
  });

  it("answers false and moves nothing when the host writes nothing", async () => {
    const { written, shown, session, writeWith } = await checked();
    const picture = session.picture();
    writeWith(async () => false);

    expect(await session.apply(correction)).toBe(false);
    expect(written).toEqual([replacement]);
    expect(shown).toHaveLength(1);
    expect(session.picture()).toBe(picture);
  });

  it("answers false and moves nothing when the write rejects", async () => {
    const escaped = escapes();
    const { shown, session, writeWith } = await checked();
    const picture = session.picture();
    writeWith(() => Promise.reject(new Error("read-only file")));

    expect(await session.apply(correction)).toBe(false);
    expect(shown).toHaveLength(1);
    expect(session.picture()).toBe(picture);
    expect(escaped).toEqual([]);
  });

  it("writes the replacement, shows the other mistakes moved on their words, and asks the server nothing", async () => {
    const { page, server, written, shown, reported, timers, session } =
      await checked();

    expect(await session.apply(correction)).toBe(true);
    expect(written).toEqual([replacement]);
    expect(page.text).toBe(replaced(before, replacement));

    expect(shown).toHaveLength(2);
    const { picture, status } = shown[1];
    expect(picture.text).toBe(page.text);
    expect(
      picture.mistakes.map((mistake) => [mistake.text, mistake.offset]),
    ).toEqual([["manger", before.indexOf("manger") + 1]]);
    expect(status).toEqual(statusOf({ activity: "done" }));

    // The host says the text changed, as for any other edit: the session plans nothing itself.
    await settle();

    expect(server.calls).toHaveLength(1);
    expect(reported).toHaveLength(1);
    expect(timers.armed).toEqual([]);
  });

  it("writes while the address cannot be used, since a correction needs no server", async () => {
    const { page, shown, session } = setup({
      text: before,
      stored: { language: "fr" },
    });

    expect(await session.apply(correction)).toBe(true);
    expect(page.text).toBe(replaced(before, replacement));
    expect(shown.map((entry) => entry.status)).toEqual([
      statusOf({ problem: "missing" }),
    ]);
  });

  it("shows nothing of a correction whose write ends after dispose", async () => {
    const { calls, session, writeWith } = await checked();
    let finish: (written: boolean) => void = () => {};
    writeWith(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );

    const applying = session.apply(correction);
    await settle();
    session.dispose();
    const count = calls.length;
    finish(true);

    // The host did write it, so the answer stays true.
    expect(await applying).toBe(true);
    expect(calls.slice(count)).toEqual([]);
  });
});

describe("settingsChanged", () => {
  it("takes a new underline without a word to the host, and keeps what it knows", async () => {
    const { page, calls, server, session } = setup({
      respond: answering("fr-errors.json"),
    });
    session.checkNow();
    await settle();
    const picture = session.picture();
    const count = calls.length;

    page.stored = { ...STORED, underline: "thick" };
    session.settingsChanged();

    expect(calls.slice(count)).toEqual(["settings"]);
    expect(session.settings().underline).toBe("thick");
    expect(session.picture()).toBe(picture);

    // The cache is the same one, so nothing is owed to the server.
    session.checkNow();
    await settle();

    expect(server.calls).toHaveLength(1);
  });

  it("takes stored settings that validate the same as no change", () => {
    const { page, calls, session } = setup();
    const settings = session.settings();

    page.stored = { url: `${SERVER}/`, language: " fr ", underline: "wavy" };
    session.settingsChanged();

    expect(calls).toEqual(["settings", "settings"]);
    expect(session.settings()).toEqual(settings);
  });

  it("starts over on a setting of the check: shows no mistake, sends again at once, keeps the forced language", async () => {
    const { page, server, shown, session } = setup({
      respond: answering("fr-errors.json"),
    });
    session.forceLanguage("en-US");
    await settle();

    expect(shown.at(-1)?.picture.mistakes).toHaveLength(2);

    page.stored = { ...STORED, picky: true };
    session.settingsChanged();

    expect(shown.at(-1)).toEqual({
      picture: { text: errors.text, mistakes: [] },
      status: statusOf({ activity: "checking", language: "en-US" }),
    });
    // The text was known under the same language: only an emptied cache sends it again.
    expect(
      server.calls.map((call) => [call.config.language, call.config.picky]),
    ).toEqual([
      ["en-US", false],
      ["en-US", true],
    ]);
    expect(session.forcedLanguage()).toBe("en-US");
    expect(session.settings().picky).toBe(true);
  });

  it.each([
    ["the address", { url: "https://other.example/v2" }],
    ["the language", { language: "fr" }],
    ["the mother tongue", { motherTongue: "de-DE" }],
    ["the preferred variants", { preferredVariants: ["fr-CH"] }],
    ["the picky mode", { picky: true }],
    ["the quiet delay", { idleSeconds: 3 }],
  ])("starts over on a change of %s", (_label, change) => {
    const stored = { url: SERVER, preferredVariants: ["fr-BE"] };
    const { page, server, shown, session } = setup({
      stored,
      respond: answering("fr-errors.json"),
    });

    page.stored = { ...stored, ...change };
    session.settingsChanged();

    expect(shown.map((entry) => entry.status.activity)).toEqual(["checking"]);
    expect(server.calls).toHaveLength(1);
  });

  it("stops on an address that becomes unusable, forgets the failure, and goes again once it is fixed", async () => {
    const { page, calls, server, shown, timers, session } = setup({
      respond: () => refusal("auth", "HTTP 403"),
    });
    session.checkNow();
    await settle();

    expect(session.status().activity).toBe("failed");

    page.stored = { language: "fr" };
    session.settingsChanged();

    expect(shown.at(-1)).toEqual({
      picture: { text: errors.text, mistakes: [] },
      status: statusOf({ problem: "missing" }),
    });

    const count = calls.length;
    session.edited();
    session.checkNow();
    await settle();

    expect(calls.slice(count)).toEqual([]);
    expect(timers.armed).toEqual([]);
    expect(server.calls).toHaveLength(1);

    page.stored = STORED;
    session.settingsChanged();

    expect(shown.at(-1)?.status).toEqual(statusOf({ activity: "checking" }));
    expect(server.calls).toHaveLength(2);
  });
});

describe("a check replaced or disposed", () => {
  it("never shows the answer of a pass sent before the check started over", async () => {
    const { page, server, shown, session } = setup();
    session.checkNow();
    await settle();

    page.stored = { ...STORED, picky: true };
    session.settingsChanged();
    server.calls[0].answer(answerOf("fr-errors.json", server.calls[0].text));
    await settle();

    expect(shown.map((entry) => entry.picture.mistakes)).toEqual([[]]);

    // The pass of the check that replaced it is the one shown.
    server.calls[1].answer(answerOf("fr-errors.json", server.calls[1].text));
    await settle();

    expect(shown).toHaveLength(2);
    expect(shown[1].status).toEqual(statusOf({ activity: "done" }));
    expect(shown[1].picture.mistakes).toHaveLength(2);
  });

  it("never shows a pass of the scheduler it replaced, even from a timer still armed", async () => {
    const { page, calls, server, timers, session } = setup({
      respond: answering("fr-errors.json"),
    });
    session.edited();
    page.stored = { ...STORED, picky: true };
    session.settingsChanged();
    await settle();
    const count = calls.length;

    timers.fire(0);
    await settle();

    expect(calls.slice(count)).toEqual([]);
    expect(server.calls).toHaveLength(1);
  });

  it("never shows the answer of a pass sent before dispose", async () => {
    const { calls, server, shown, session } = setup();
    session.checkNow();
    await settle();

    session.dispose();
    const count = calls.length;
    server.calls[0].answer(answerOf("fr-errors.json", server.calls[0].text));
    await settle();

    expect(shown).toEqual([]);
    expect(calls.slice(count)).toEqual([]);
  });

  // A pass with nothing to ask the server has its outcome before the host gets control back, so
  // only the session stands between that outcome and a host that has moved on in the same turn.
  it("never shows a pass that needed no server once the check started over", async () => {
    const { page, shown, session } = setup({ text: "" });

    session.checkNow();
    page.stored = { ...STORED, picky: true };
    session.settingsChanged();
    await settle();

    expect(shown.map((entry) => entry.status.activity)).toEqual([
      "checking",
      "done",
    ]);
  });

  it("never shows a pass that needed no server once the session is disposed", async () => {
    const { calls, session } = setup({ text: "" });

    session.checkNow();
    session.dispose();
    const count = calls.length;
    await settle();

    expect(calls.slice(count)).toEqual([]);
  });
});

describe("dispose", () => {
  it("reaches the host no more, whatever is asked of the session", async () => {
    const { page, calls, server, timers, session } = setup({
      respond: answering("fr-errors.json"),
    });
    // A timer armed before the dispose, which nothing cancels.
    session.edited();
    session.dispose();
    const count = calls.length;

    page.stored = { ...STORED, picky: true };
    session.edited();
    session.checkNow();
    session.forceLanguage("en-US");
    session.settingsChanged();
    const applied = await session.apply({
      offset: 0,
      length: 2,
      expected: "Je",
      value: "Tu",
    });
    const picture = session.picture();
    session.status();
    session.settings();
    timers.fire();
    await settle();

    expect(applied).toBe(false);
    expect(session.forcedLanguage()).toBeNull();
    expect(picture).toEqual({ text: "", mistakes: [] });
    expect(calls.slice(count)).toEqual([]);
    expect(server.calls).toEqual([]);
    expect(timers.armed).toHaveLength(1);
  });
});

describe("status, picture and settings", () => {
  it("names the language learned from the server when none is forced or set", async () => {
    const { session } = setup({
      stored: { url: SERVER },
      respond: answering("fr-errors.json"),
    });

    expect(session.status().language).toBeNull();

    session.checkNow();
    await settle();

    expect(session.status().language).toBe("fr");
  });

  it("answers the picture of the check, the one the host was last shown", async () => {
    const { shown, session } = setup({ respond: answering("fr-errors.json") });

    session.checkNow();
    await settle();

    expect(session.picture()).toBe(shown[0].picture);
  });

  it("answers the settings as validated, never as stored", () => {
    const stored = {
      url: `${SERVER}//`,
      language: " fr ",
      picky: "yes",
      idleSeconds: 999,
      unknown: true,
    };
    const { session } = setup({ stored });

    expect(session.settings()).toEqual(normalize(stored));
  });

  it("hands the settings out read-only", () => {
    const { session } = setup();
    const settings = session.settings();

    // @ts-expect-error A host reads the settings to draw, never to change them.
    settings.picky = false;

    expect(session.settings().picky).toBe(false);
  });
});
