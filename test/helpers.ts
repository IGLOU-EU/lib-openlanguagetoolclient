// SPDX-License-Identifier: LGPL-3.0-or-later
// Copyright (C) 2026 Adrien Kara

// What the suites read from outside the library, the server they check against, and the clock they
// own. The captured answers come with the text that was sent, taken from cases.json, the file
// capture.mjs sends from, otherwise the text would live in two places and the offsets of a capture
// would no longer point at anything.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { onTestFinished } from "vitest";
import type { Check } from "../src/document-check.js";
import type {
  CheckResult,
  FailureKind,
  Match,
  ServerConfig,
} from "../src/languagetool.js";

const FIXTURES_DIR = join(import.meta.dirname, "fixtures");

interface CaseEntry {
  file: string;
  text: string;
  params: Record<string, string>;
  status?: number;
}

interface Fixtures {
  server: string;
  cases: CaseEntry[];
}

/** The shape of a captured /check answer, as far as the suites read it. */
export interface ServerAnswer {
  language: {
    code: string;
    detectedLanguage: { code: string; confidence: number };
  };
  matches: {
    offset: number;
    length: number;
    rule: {
      id: string;
      issueType: string;
      category: { id: string; name: string };
    };
  }[];
}

export interface Case {
  text: string;
  params: Record<string, string>;
  status: number;
  body: string;
}

/** The single source of truth for the texts, the parameters and the server. */
export const fixtures = JSON.parse(
  readFileSync(join(FIXTURES_DIR, "cases.json"), "utf8"),
) as Fixtures;

/** A captured case: the text sent, the parameters, the body received. */
export function loadCase(file: string): Case {
  const entry = fixtures.cases.find((candidate) => candidate.file === file);
  if (entry === undefined)
    throw new Error(`case missing from cases.json: ${file}`);
  return {
    text: entry.text,
    params: entry.params,
    status: entry.status ?? 200,
    body: readFileSync(join(FIXTURES_DIR, file), "utf8"),
  };
}

/** A captured case whose body is a successful /check answer. */
export function loadAnswer(file: string): Case & { json: ServerAnswer } {
  const captured = loadCase(file);
  return { ...captured, json: JSON.parse(captured.body) as ServerAnswer };
}

/** A value its type forbids, to prove a contract against data nobody checked. */
export function untyped<T>(value: unknown): T {
  return value as T;
}

export type Respond = (text: string, config: ServerConfig) => CheckResult;

interface Call {
  text: string;
  config: ServerConfig;
  answer: (result: CheckResult) => void;
  refuse: (reason: unknown) => void;
}

/**
 * The injected check. While `respond` is set every request is answered at once, otherwise each one
 * waits for the test to answer or refuse it.
 */
export function recorder(initial?: Respond) {
  const calls: Call[] = [];
  let respond = initial;
  const check: Check = (text, config) =>
    new Promise<CheckResult>((resolve, reject) => {
      calls.push({ text, config, answer: resolve, refuse: reject });
      if (respond !== undefined) resolve(respond(text, config));
    });

  return {
    calls,
    check,
    answerWith(next: Respond | undefined): void {
      respond = next;
    },
    /** What each request carried, and under which language. */
    requests(): [string, string | undefined][] {
      return calls.map((call) => [call.text, call.config.language]);
    },
  };
}

/** What a capture holds of a match beyond what the shared helpers type. */
type CapturedMatch = ServerAnswer["matches"][number] & {
  message: string;
  replacements: { value: string }[];
};

/**
 * A capture's answer to a text that holds the captured one somewhere: its matches moved to where
 * that text sits, none where it does not, its language and confidence as the server gave them.
 */
export function answerOf(file: string, sent: string): CheckResult {
  const { text, json } = loadAnswer(file);
  const at = sent.indexOf(text);
  const captured = json.matches as CapturedMatch[];
  const matches =
    at < 0
      ? []
      : captured.map(
          (match): Match => ({
            offset: at + match.offset,
            length: match.length,
            message: match.message,
            replacements: match.replacements.map(
              (replacement) => replacement.value,
            ),
            ruleId: match.rule.id,
            categoryId: match.rule.category.id,
            categoryName: match.rule.category.name,
            issueType: match.rule.issueType,
          }),
        );
  return {
    matches,
    detectedLanguage: json.language.detectedLanguage.code,
    confidence: json.language.detectedLanguage.confidence,
    failure: null,
  };
}

export function answering(file: string): Respond {
  return (sent) => answerOf(file, sent);
}

/** A refusal as the server client reports one: no match, no language, no confidence. */
export function refusal(kind: FailureKind, detail: string): CheckResult {
  return {
    matches: [],
    detectedLanguage: null,
    confidence: null,
    failure: { kind, detail },
  };
}

/**
 * What the clock hands out for a timer. An object, so cancelling the wrong timer cannot pass for the
 * right one on two equal numbers.
 */
export interface Handle {
  timer: number;
}

interface Timer {
  handle: Handle;
  callback: () => void;
  ms: number;
}

/**
 * The clock a test owns in place of the platform's timers, so that the timing is decided by the test
 * and not by the machine it runs on. Every timer armed is kept, every handle cleared is recorded, and
 * a timer fires only when the test says so.
 */
export function clock() {
  const armed: Timer[] = [];
  const cleared: Handle[] = [];

  return {
    armed,
    cleared,
    setTimer(callback: () => void, ms: number): Handle {
      const handle = { timer: armed.length };
      armed.push({ handle, callback, ms });
      return handle;
    },
    clearTimer(handle: Handle): void {
      cleared.push(handle);
    },
    /** True when this exact timer's handle went to clearTimer. */
    cancelled(index: number): boolean {
      return cleared.includes(armed[index].handle);
    },
    /** The delay of every timer armed so far, in order. */
    delays(): number[] {
      return armed.map((timer) => timer.ms);
    },
    /** Runs a timer's callback, as the platform would at the end of its delay. */
    fire(index = armed.length - 1): void {
      const timer = armed[index];
      if (timer === undefined)
        throw new Error("no timer was armed, so nothing could fire");
      // The platform never runs a cleared timer, so a test that fires one proves nothing.
      if (cleared.includes(timer.handle))
        throw new Error("a cleared timer never fires");
      timer.callback();
    },
  };
}

/**
 * The rejections that escaped while the test ran. A swallowed rejection leaves no trace by
 * definition, so the proof is taken the other way round: an escaped one lands in this list, and the
 * list stays empty.
 */
export function escapes(): string[] {
  const seen: string[] = [];
  const watch = (reason: unknown): void => {
    seen.push(String(reason));
  };
  process.on("unhandledRejection", watch);
  onTestFinished(() => {
    process.off("unhandledRejection", watch);
  });
  return seen;
}

/** Lets every promise the check chained settle: one turn of the event loop drains them all. */
export function settle(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}
