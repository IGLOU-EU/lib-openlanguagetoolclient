// SPDX-License-Identifier: LGPL-3.0-or-later
// Copyright (C) 2026 Adrien Kara

// The check of one document over its whole life, as its host drives it: when a pass leaves, which
// status the host is told, how a correction is written, and what a change of settings undoes. The
// host is reached through its contract alone, so every add-on orchestrates a document the same way.

import {
  type Correction,
  createDocumentCheck,
  type DocumentCheck,
  isCorrection,
  type Picture,
  stillCovers,
} from "./document-check.js";
import type { Activity, Host, Status } from "./host.js";
import type { Failure } from "./languagetool.js";
import { createScheduler, type Scheduler } from "./scheduler.js";
import {
  type AddressProblem,
  addressProblem,
  DEFAULTS,
  normalize,
  type Settings,
} from "./settings.js";

export interface SessionOptions {
  /** The language forced on this document before, which outlives a session. */
  forced?: string | null;
  /** The timers of the scheduler: the global ones, unless a test brings its own clock. */
  timers?: {
    // Methods, so that a clock may type its handle as it likes: the scheduler only hands a handle
    // back to the clock that made it.
    setTimer(callback: () => void, ms: number): unknown;
    clearTimer(handle: unknown): void;
  };
}

export interface Session {
  /** The text changed: a pass leaves once the writer stops for the quiet delay of the settings. */
  edited(): void;
  /** A pass leaves at once. */
  checkNow(): void;
  /** Imposes a language on the document, or hands it back to the detection with null, and checks. */
  forceLanguage(code: string | null): void;
  /** The language imposed on the document, as the check reads what it was given. */
  forcedLanguage(): string | null;
  /**
   * Writes a correction through the host, if the text still holds what it replaces. True when the
   * text was written. No pass follows: the host says the text changed, as for any other edit.
   */
  apply(correction: Correction): Promise<boolean>;
  /** The stored settings changed: they are read again, and the check starts over if it needs to. */
  settingsChanged(): void;
  /** The settings in force, as validated. The host reads them to draw, and never changes them. */
  settings(): Readonly<Settings>;
  /** The mistakes of the text as it stands. */
  picture(): Picture;
  status(): Status;
  /** Ends the session: nothing of it reaches the host any more. */
  dispose(): void;
}

// The thickness of the mark is drawn by the host alone. Every other setting is fixed into the check
// or its scheduler when they are built, so a change to one of them builds them again.
const CHECK_KEYS = (Object.keys(DEFAULTS) as (keyof Settings)[]).filter(
  (key) => key !== "underline",
);

const GLOBAL_TIMERS: Required<SessionOptions>["timers"] = {
  setTimer: (callback, ms) => setTimeout(callback, ms),
  clearTimer: (handle: ReturnType<typeof setTimeout>) => clearTimeout(handle),
};

const NOTHING: Picture = { text: "", mistakes: [] };

/** A check and the scheduler of its passes, built and replaced together. */
interface Engine {
  readonly check: DocumentCheck;
  readonly scheduler: Scheduler;
}

/**
 * Calls nothing on the host but settings, and the first pass leaves when the host asks for one: a
 * host often keeps its session in a variable its own members read, which a call made while the
 * session is being built would find unset.
 */
export function createSession(
  host: Host,
  options: SessionOptions = {},
): Session {
  const timers = options.timers ?? GLOBAL_TIMERS;
  let settings = normalize(host.settings());
  let problem: AddressProblem | null = addressProblem(settings);
  let activity: Activity = "owed";
  let failure: Failure | null = null;
  let disposed = false;

  const status = (): Status => ({
    problem,
    activity,
    failure,
    language: engine.check.languageInForce(),
  });

  const build = (forced: string | null): Engine => {
    const built: Engine = {
      // Called through the host, so that a host written as a class keeps its this.
      check: createDocumentCheck({
        settings,
        check: (text, config) => host.check(text, config),
        read: () => host.read(),
        forced,
      }),
      scheduler: createScheduler({
        run: () => run(built),
        // The one place seconds become milliseconds: the setting keeps the unit it is typed in.
        delay: settings.idleSeconds * 1000,
        setTimer: timers.setTimer,
        clearTimer: timers.clearTimer,
      }),
    };
    return built;
  };

  const run = async (from: Engine): Promise<void> => {
    const outcome = await from.check.pass();
    // A pass that asked the server nothing has its outcome before the host can replace or dispose
    // the check, so the check turning a dropped pass to null is not enough.
    if (outcome === null || disposed || from !== engine) return;
    activity = outcome.state;
    failure = outcome.failure;
    host.show(engine.check.picture(), status());
  };

  const start = (now: boolean): void => {
    if (disposed || problem !== null) return;
    activity = "checking";
    if (now) engine.scheduler.runNow();
    else engine.scheduler.request();
    host.report(status());
  };

  let engine = build(options.forced ?? null);

  return {
    edited: () => start(false),

    checkNow: () => start(true),

    forceLanguage(code) {
      if (disposed) return;
      engine.check.forceLanguage(code);
      start(true);
    },

    forcedLanguage: () => engine.check.forcedLanguage(),

    async apply(correction) {
      // Checked here once rather than by every host: a correction often arrives as the argument of
      // a command or in a message, which no compiler typed.
      if (disposed || !isCorrection(correction)) return false;
      const before = host.read();
      if (!stillCovers(before.text, correction)) return false;
      const replacement = {
        offset: correction.offset,
        length: correction.length,
        value: correction.value,
      };

      let written: boolean;
      try {
        written = await host.write(replacement);
      } catch {
        return false;
      }
      if (!written) return false;
      // Written all the same, but nothing of a disposed session reaches the host any more.
      if (disposed) return true;

      engine.check.corrected(before, replacement);
      host.show(engine.check.picture(), status());
      return true;
    },

    settingsChanged() {
      if (disposed) return;
      const next = normalize(host.settings());
      // By value, since the preferred variants are a list.
      const same = CHECK_KEYS.every(
        (key) => JSON.stringify(next[key]) === JSON.stringify(settings[key]),
      );
      settings = next;
      if (same) return;

      // A timer the old scheduler still holds then runs a pass the disposed check answers with null.
      const forced = engine.check.forcedLanguage();
      engine.check.dispose();
      engine = build(forced);
      problem = addressProblem(settings);
      failure = null;
      if (problem === null) {
        activity = "checking";
        engine.scheduler.runNow();
      } else {
        activity = "owed";
      }
      // The picture of a check just built holds no mistake, which takes off what was drawn.
      host.show(engine.check.picture(), status());
    },

    settings: () => settings,

    // A disposed check still reads the text for its picture, and the host is no longer to be read.
    picture: () => (disposed ? NOTHING : engine.check.picture()),

    status,

    dispose() {
      disposed = true;
      engine.check.dispose();
    },
  };
}
