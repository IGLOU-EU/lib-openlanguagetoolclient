// SPDX-License-Identifier: LGPL-3.0-or-later
// Copyright (C) 2026 Adrien Kara

// The check of one document: what of it leaves for the server and in what order, which language
// each request carries, what is remembered of the answers, and the mistakes of the text as it
// stands. One instance per document, so nothing of one document reaches another.

import {
  afterReplacement,
  type Block,
  blockAt,
  chunkBlocks,
  matchesForBlocks,
  missingBlocks,
  prune,
  type Reading,
  splitMatches,
} from "./blocks.js";
import { type Family, familyOf } from "./families.js";
import type {
  CheckResult,
  Failure,
  Match,
  ServerConfig,
} from "./languagetool.js";
import { DETECT_LANGUAGE, type Settings } from "./settings.js";

export { type Correction, isCorrection } from "./correction.js";

// Measured against the server: it refuses a text over 30,000 characters with an HTTP 413, and the
// public LanguageTool API stops at 20,000. Cutting at 20,000 passes on both, and a request stays
// under half a second up to that size.
export const CHUNK_LIMIT = 20000;

// Below this the language the server announces is not to be trusted: measured at 0.20 on six
// characters and 0.66 on a twenty character paragraph, wrong as often as right, against 0.99 from
// seventy four characters up.
export const CONFIDENCE_FLOOR = 0.9;

export type Check = (
  text: string,
  config: ServerConfig,
) => Promise<CheckResult>;

export interface Mistake extends Match {
  readonly family: Family;
  /** The text the mistake covers, read from the text it was placed in. */
  readonly text: string;
}

export interface Picture {
  /** The text the offsets count in. */
  readonly text: string;
  /** Offsets absolute in `text`, in the order of the blocks. */
  readonly mistakes: readonly Mistake[];
}

export type PassState = "done" | "owed" | "failed";

export interface PassOutcome {
  state: PassState;
  /** The first failure of the pass, null when every request was answered. */
  failure: Failure | null;
}

export interface Replacement {
  offset: number;
  length: number;
  value: string;
}

export interface DocumentCheckOptions {
  /** Read with the document as scope, fixed for the life of the check. */
  settings: Settings;
  /** languagetool.check in production, a recorder in the tests. */
  check: Check;
  /** The document's text as it stands, and where its prose is. */
  read: () => Reading;
  /** Carried over when the check is rebuilt. */
  forced?: string | null;
}

export interface DocumentCheck {
  /** One pass. Never throws. Null when disposed, or when a pass is already in flight. */
  pass(): Promise<PassOutcome | null>;
  /** The mistakes of the text as it stands, the same object while nothing changed. */
  picture(): Picture;
  /** Called after a correction was written, with the reading of the text from before the write. */
  corrected(before: Reading, replacement: Replacement): void;
  forceLanguage(code: string | null): void;
  forcedLanguage(): string | null;
  languageInForce(): string | null;
  dispose(): void;
}

export function createDocumentCheck(
  options: DocumentCheckOptions,
): DocumentCheck {
  const { settings, check, read } = options;
  // The settings are fixed for the life of the check, and a change rebuilds it.
  const configured =
    settings.language === DETECT_LANGUAGE ? null : settings.language;

  // Keyed by the text of a paragraph, so an edited one misses and an untouched one hits.
  let cache = new Map<string, Match[]>();
  // The matches of a paragraph just corrected, moved around the correction. They are shown until
  // the server answers, and never decide what is sent: the paragraph stays a miss of the cache.
  let provisional = new Map<string, Match[]>();
  // A wrong guess is worse than none: the server checks against the dictionary of the language it
  // is told, so a French paragraph taken for Italian comes back full of Italian spelling errors.
  let learned: string | null = null;
  let forced = codeOf(options.forced);
  let stale = false;
  let running = false;
  let disposed = false;
  let revision = 0;
  let memo: { text: string; revision: number; picture: Picture } | null = null;

  const languageInForce = (): string | null => forced ?? configured ?? learned;

  // Every edit leaves the previous text of a paragraph behind, and without this the maps would grow
  // with the session instead of the document.
  const pruneTo = (blocks: readonly Block[]): void => {
    cache = prune(cache, blocks);
    provisional = prune(provisional, blocks);
    revision += 1;
  };

  // The injected check is not bound by the server client's promise never to throw, and the
  // add-on must never block writing whatever fails.
  const ask = async (text: string, language: string): Promise<CheckResult> => {
    try {
      return await check(text, {
        url: settings.url,
        language,
        motherTongue: settings.motherTongue,
        preferredVariants: settings.preferredVariants,
        picky: settings.picky,
      });
    } catch (error) {
      return {
        matches: [],
        detectedLanguage: null,
        confidence: null,
        failure: { kind: "unreachable", detail: String(error) },
      };
    }
  };

  const run = async (): Promise<PassOutcome | null> => {
    // Thrown away here rather than when the language changed, so that a pass already waiting on
    // the server files its answers, given under the previous language, into the cache condemned.
    if (stale) {
      stale = false;
      cache = new Map();
      provisional = new Map();
      revision += 1;
    }

    const { blocks } = read();
    // While the language is unknown the whole text goes out: a lone paragraph is too short for the
    // server to name its language. Once it is known, only what the cache misses goes out.
    const learning = languageInForce() === null;
    const texts = learning
      ? blocks.map((block) => block.text)
      : missingBlocks(blocks, cache);

    let failure: Failure | null = null;
    // One request after the other, never all at once: a pasted page fired in parallel had the
    // server refuse most of it, and what answers is often a small machine or the public instance.
    for (const chunk of chunkBlocks(texts, CHUNK_LIMIT)) {
      // Read again for every chunk, since the one before may have named the language.
      const language = languageInForce() ?? DETECT_LANGUAGE;
      const result = await ask(chunk.text, language);
      if (disposed) return null;
      if (result.failure !== null) {
        failure ??= result.failure;
        continue;
      }

      for (const part of splitMatches(result.matches, chunk.parts))
        cache.set(part.text, part.matches);
      revision += 1;

      // Under an imposed language the server still names the one it detects, which says nothing
      // of the language the text was checked as.
      const confident =
        result.confidence !== null && result.confidence >= CONFIDENCE_FLOOR;
      if (
        learned === null &&
        language === DETECT_LANGUAGE &&
        confident &&
        result.detectedLanguage
      ) {
        learned = result.detectedLanguage;
      }
    }

    // Against the text as it stands now, which the writer may have moved meanwhile.
    const now = read().blocks;
    pruneTo(now);
    // A language changed meanwhile condemns what this pass filed, so the text is owed a pass under
    // the new one. A refused block is always owed, so the failure is told first or a dead server
    // would read as a check that never ends.
    const owed = stale || missingBlocks(now, cache).length > 0;
    return {
      state: failure !== null ? "failed" : owed ? "owed" : "done",
      failure,
    };
  };

  return {
    async pass() {
      if (disposed || running) return null;
      running = true;
      try {
        return await run();
      } finally {
        running = false;
      }
    },

    picture() {
      const { text, blocks } = read();
      if (disposed) return { text, mistakes: [] };
      // Keyed by the text alone: for one text the reading always answers the same blocks.
      if (memo !== null && memo.text === text && memo.revision === revision)
        return memo.picture;

      const mistakes = matchesForBlocks(blocks, cache, provisional).map(
        (match) => ({
          ...match,
          family: familyOf(match.issueType),
          text: text.slice(match.offset, match.offset + match.length),
        }),
      );
      memo = { text, revision, picture: { text, mistakes } };
      return memo.picture;
    },

    // The paragraph is read before the write for the matches it is keyed by, and after it for the
    // text it is keyed by now, so the mistakes left in it keep their marks until the server answers.
    corrected(before, replacement) {
      const was = blockAt(before.blocks, replacement.offset);
      if (was === null) return;
      const first = was.block.parts[0];
      if (first === undefined) return;
      const now = read().blocks;
      const written = blockAt(now, first.start);
      if (written === null) return;

      const known =
        cache.get(was.block.text) ?? provisional.get(was.block.text) ?? [];
      provisional.set(
        written.block.text,
        afterReplacement(
          known,
          was.offset,
          replacement.length,
          replacement.value,
        ),
      );
      pruneTo(now);
    },

    // The learned language goes too: it was named under the language left behind, and a detection
    // asked for again has to be free to name another one.
    forceLanguage(code) {
      forced = codeOf(code);
      learned = null;
      stale = true;
      revision += 1;
    },

    forcedLanguage: () => forced,

    languageInForce,

    dispose() {
      disposed = true;
    },
  };
}

/** Whether the text at the span is still exactly `expected`: the guard before any write. */
export function stillCovers(
  text: string,
  at: { offset: number; length: number; expected: string },
): boolean {
  if (typeof text !== "string" || typeof at?.expected !== "string")
    return false;
  const { offset, length, expected } = at;
  if (
    !Number.isInteger(offset) ||
    !Number.isInteger(length) ||
    offset < 0 ||
    length < 0
  )
    return false;
  // A bare slice clamps a span running past the end and counts a negative offset from the end, so
  // either would read as found and the write would land where nobody looked.
  if (offset + length > text.length) return false;
  return text.slice(offset, offset + length) === expected;
}

/** A language to impose, or null for the detection: an empty choice imposes nothing. */
function codeOf(code: unknown): string | null {
  const text = typeof code === "string" ? code.trim() : "";
  return text === "" || text === DETECT_LANGUAGE ? null : text;
}
