// SPDX-License-Identifier: LGPL-3.0-or-later
// Copyright (C) 2026 Adrien Kara

// The LanguageTool server client. It talks to the server and normalises its answer, and it never
// throws: a failure is reported, because the add-on must never block writing or saving.

import { DETECT_LANGUAGE, TRAILING_SLASHES } from "./settings.js";

export interface ServerConfig {
  /** API root, for example "https://lt.example/v2". */
  url: string;
  /** A language code, or DETECT_LANGUAGE. */
  language?: string;
  motherTongue?: string;
  preferredVariants?: string[];
  picky?: boolean;
  /** Exceeding it is reported as an unreachable server. */
  timeoutMs?: number;
}

export interface Match {
  /** In UTF-16 code units, hence indexable as is in a JavaScript string. */
  offset: number;
  length: number;
  message: string;
  replacements: string[];
  ruleId: string;
  categoryId: string;
  /**
   * The kind of mistake as the server names it, in the language it checked: finer than
   * `issueType` and already translated. Empty when the server says nothing usable.
   */
  categoryName: string;
  /**
   * The one field that means the same thing whatever the language, where `categoryId` is named
   * per language. Empty when the server says nothing usable.
   */
  issueType: string;
}

export interface Language {
  /** As the server spells it, for example "English (US)". */
  name: string;
  code: string;
  /** Equal to `code` unless the entry is a variant of a language. */
  longCode: string;
}

export type FailureKind = "unreachable" | "auth" | "quota" | "malformed";

export interface Failure {
  kind: FailureKind;
  detail: string;
}

export interface CheckResult {
  matches: Match[];
  detectedLanguage: string | null;
  /**
   * How sure the server is of the language it detected, null when it reports no usable number.
   * The caller decides from it whether the language may be imposed on later requests.
   */
  confidence: number | null;
  failure: Failure | null;
}

export interface LanguagesResult {
  languages: Language[];
  failure: Failure | null;
}

/**
 * What carries a request to the server: the global fetch, or one an add-on brings for what fetch
 * cannot do where it runs. It is asked for no more than the client hands over, so either fits as it
 * is.
 */
export type Transport = (
  url: string,
  init: {
    method?: string;
    headers?: Record<string, string>;
    body?: URLSearchParams;
    signal?: AbortSignal;
  },
) => Promise<Response>;

/** The length kept of a failure's detail: the server may answer at great length. */
const DETAIL_LIMIT = 200;

// Measured on a personal server on the local network: 25 ms for a short text, 292 ms at worst on
// 10,000 characters. Ten seconds leave room for a cold start that loads the language models or a
// slow link, while bounding a hung connection that fetch would otherwise wait on forever.
const DEFAULT_TIMEOUT_MS = 10000;

export async function check(
  text: string,
  config: ServerConfig,
  transport?: Transport,
): Promise<CheckResult> {
  if (typeof text !== "string" || text.trim() === "") {
    return {
      matches: [],
      detectedLanguage: null,
      confidence: null,
      failure: null,
    };
  }

  // The caller is typed, the settings it forwards are not checked by anyone at runtime.
  const settings: Partial<ServerConfig> = config ?? {};
  const timeoutMs = timeoutOf(settings);

  try {
    const endpoint = endpointOf(settings, "check");
    const response = await (transport ?? fetch)(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: requestBody(text, settings),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const body = await response.text();
    if (!response.ok) {
      return failed(
        kindForStatus(response.status),
        `HTTP ${response.status} ${excerpt(body)}`,
      );
    }
    return normalizeCheck(body);
  } catch (error) {
    return failed("unreachable", networkDetail(error, timeoutMs));
  }
}

/** The languages the server offers. Only `url` and `timeoutMs` are read. */
export async function languages(
  config: ServerConfig,
  transport?: Transport,
): Promise<LanguagesResult> {
  const settings: Partial<ServerConfig> = config ?? {};
  const timeoutMs = timeoutOf(settings);

  try {
    const endpoint = endpointOf(settings, "languages");
    const response = await (transport ?? fetch)(endpoint, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    const body = await response.text();
    if (!response.ok) {
      return noLanguages(
        kindForStatus(response.status),
        `HTTP ${response.status} ${excerpt(body)}`,
      );
    }
    return normalizeLanguages(body);
  } catch (error) {
    return noLanguages("unreachable", networkDetail(error, timeoutMs));
  }
}

// An unusable value must not doom every check, and a number spelled as a string still means it.
function timeoutOf(config: Partial<ServerConfig>): number {
  const configured = Number(config.timeoutMs);
  return Number.isFinite(configured) && configured > 0
    ? configured
    : DEFAULT_TIMEOUT_MS;
}

function endpointOf(config: Partial<ServerConfig>, path: string): string {
  return `${String(config.url).replace(TRAILING_SLASHES, "")}/${path}`;
}

function requestBody(
  text: string,
  config: Partial<ServerConfig>,
): URLSearchParams {
  const params = new URLSearchParams();
  const language = config.language || DETECT_LANGUAGE;

  params.set("text", text);
  params.set("language", language);

  if (config.motherTongue) params.set("motherTongue", config.motherTongue);
  // The server rejects the whole request with a 400 if preferredVariants comes with an explicit
  // language.
  if (language === DETECT_LANGUAGE && config.preferredVariants?.length) {
    params.set("preferredVariants", config.preferredVariants.join(","));
  }
  if (config.picky) params.set("level", "picky");

  return params;
}

function kindForStatus(status: number): FailureKind {
  if (status === 429) return "quota";
  if (status === 401 || status === 403) return "auth";
  // A stopped instance behind a reverse proxy shows up as a 5xx, not as a connection failure.
  if (status >= 500) return "unreachable";
  return "malformed";
}

function normalizeCheck(body: string): CheckResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return failed("malformed", `unreadable response: ${excerpt(body)}`);
  }

  const rawMatches = at(parsed, "matches");
  if (!Array.isArray(rawMatches)) {
    return failed(
      "malformed",
      `matches field missing or invalid: ${excerpt(body)}`,
    );
  }

  const matches: Match[] = [];
  for (const match of rawMatches) {
    const offset = at(match, "offset");
    const length = at(match, "length");
    // offset and length carry the whole conversion into a range: one unusable value makes the
    // whole answer unusable.
    if (!isFiniteNumber(offset) || !isFiniteNumber(length)) {
      return failed(
        "malformed",
        `match without usable offset or length: ${excerpt(body)}`,
      );
    }
    matches.push({
      offset,
      length,
      message: textAt(match, "message"),
      replacements: replacementsOf(at(match, "replacements")),
      ruleId: textAt(match, "rule", "id"),
      categoryId: textAt(match, "rule", "category", "id"),
      categoryName: textAt(match, "rule", "category", "name"),
      issueType: textAt(match, "rule", "issueType"),
    });
  }

  const detected = at(parsed, "language", "detectedLanguage", "code");
  const requested = at(parsed, "language", "code");
  const confidence = at(parsed, "language", "detectedLanguage", "confidence");

  return {
    matches,
    detectedLanguage:
      typeof detected === "string"
        ? detected
        : typeof requested === "string"
          ? requested
          : null,
    // Anything but a number is no measure of anything, and a caller that compares it to a
    // threshold must not read a string as a low score.
    confidence: isFiniteNumber(confidence) ? confidence : null,
    failure: null,
  };
}

function replacementsOf(replacements: unknown): string[] {
  if (!Array.isArray(replacements)) return [];
  return replacements
    .map((replacement) => at(replacement, "value"))
    .filter((value) => typeof value === "string");
}

function normalizeLanguages(body: string): LanguagesResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return noLanguages("malformed", `unreadable response: ${excerpt(body)}`);
  }

  if (!Array.isArray(parsed)) {
    return noLanguages(
      "malformed",
      `expected a list of languages: ${excerpt(body)}`,
    );
  }

  // A picker cannot show a language it cannot name or ask for, so such an entry is dropped.
  const kept: Language[] = [];
  for (const entry of parsed) {
    const name = at(entry, "name");
    const code = at(entry, "code");
    const longCode = at(entry, "longCode");
    if (
      typeof name === "string" &&
      typeof code === "string" &&
      typeof longCode === "string"
    ) {
      kept.push({ name, code, longCode });
    }
  }

  return { languages: kept, failure: null };
}

function noLanguages(kind: FailureKind, detail: string): LanguagesResult {
  return { languages: [], failure: { kind, detail } };
}

function failed(kind: FailureKind, detail: string): CheckResult {
  return {
    matches: [],
    detectedLanguage: null,
    confidence: null,
    failure: { kind, detail },
  };
}

// Every network failure is reported as unreachable, but the detail must keep the diagnosis
// possible: a timeout, a refused certificate, a silent DNS and a closed port all give the same
// "TypeError: fetch failed" otherwise.
function networkDetail(error: unknown, timeoutMs: number): string {
  if (at(error, "name") === "TimeoutError")
    return `timeout of ${timeoutMs} ms exceeded`;
  const cause = at(error, "cause", "message");
  return typeof cause === "string" && cause !== ""
    ? `${String(error)}: ${cause}`
    : String(error);
}

function excerpt(body: string): string {
  return body.trim().slice(0, DETAIL_LIMIT);
}

/** The value at the end of a path of keys, undefined as soon as a step is not an object. */
function at(value: unknown, ...path: string[]): unknown {
  let current = value;
  for (const key of path) {
    if (typeof current !== "object" || current === null) return undefined;
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}

/** Anything but a string reads as a field nobody filled in. */
function textAt(value: unknown, ...path: string[]): string {
  const found = at(value, ...path);
  return typeof found === "string" ? found : "";
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}
