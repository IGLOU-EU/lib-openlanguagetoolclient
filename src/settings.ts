// SPDX-License-Identifier: LGPL-3.0-or-later
// Copyright (C) 2026 Adrien Kara

// The settings as the library reads them. An add-on hands over what its settings store holds, which
// a hand edited file or an older version may have filled with anything, so every field is checked
// here and a check never depends on the store being sound.

/**
 * The server's own word for "detect the language yourself". It decides whether preferred variants
 * may be sent at all: the server answers HTTP 400 to variants carried by a request that also
 * imposes a language.
 */
export const DETECT_LANGUAGE = "auto";

/** The thicknesses of the mark, from the thinnest to the thickest. */
export const UNDERLINES = ["thin", "normal", "thick"] as const;

export type Underline = (typeof UNDERLINES)[number];

// Below the minimum a check fires between two words, above the maximum it reads as a checker that
// stopped.
export const MIN_IDLE_SECONDS = 0.5;
export const MAX_IDLE_SECONDS = 60;

/**
 * The trailing slashes an address is kept without. The server client cuts them off again from
 * whatever it is handed, because one slash too many sends every request to an address the server
 * may answer with a 404, and one declaration keeps the two cuts agreeing on what a slash is.
 */
export const TRAILING_SLASHES = /\/+$/;

export interface Settings {
  /** API root, with no trailing slash, empty when unset. */
  url: string;
  /** A language code, or DETECT_LANGUAGE. */
  language: string;
  /** Empty when none is set. */
  motherTongue: string;
  /** Empty unless the language is DETECT_LANGUAGE. */
  preferredVariants: string[];
  picky: boolean;
  underline: Underline;
  /** Quiet typing a check waits for. */
  idleSeconds: number;
}

/** What normalize falls back on when the settings hold an unusable value. */
export const DEFAULTS: Readonly<Settings> = {
  url: "",
  language: DETECT_LANGUAGE,
  motherTongue: "",
  preferredVariants: [],
  picky: false,
  underline: "normal",
  idleSeconds: 1.5,
};

/**
 * The settings a check is built on: every one but the thickness of the mark, which only the host
 * draws with. A change to one of them starts a session over, and whatever a host built on the same
 * settings has to follow.
 */
export const CHECK_SETTINGS: readonly (keyof Settings)[] = (
  Object.keys(DEFAULTS) as (keyof Settings)[]
).filter((key) => key !== "underline");

/** What keeps the address from being used, for the add-on to put into words. */
export type AddressProblem = "missing" | "invalid" | "notHttp";

/** Turns whatever the settings store holds into usable settings. Never throws. */
export function normalize(raw: unknown): Settings {
  const fields = (
    typeof raw === "object" && raw !== null ? raw : {}
  ) as Partial<Record<keyof Settings, unknown>>;
  const language = textOf(fields.language) || DEFAULTS.language;
  return {
    url: textOf(fields.url).replace(TRAILING_SLASHES, ""),
    language,
    motherTongue: textOf(fields.motherTongue),
    // The server answers HTTP 400 to preferred variants sent with an explicit language, and the
    // check then returns nothing at all, so that pair must not be representable.
    preferredVariants:
      language === DETECT_LANGUAGE ? listOf(fields.preferredVariants) : [],
    picky: fields.picky === true,
    underline: levelOf(fields.underline),
    idleSeconds: secondsOf(fields.idleSeconds),
  };
}

/**
 * Only the address is judged, the one field the library cannot do without. A language the server
 * does not know comes back from it as an ordinary failure, which the check already reports.
 */
export function addressProblem(settings: Settings): AddressProblem | null {
  const url = textOf(settings?.url);
  if (url === "") return "missing";

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return "invalid";
  }
  return parsed.protocol === "http:" || parsed.protocol === "https:"
    ? null
    : "notHttp";
}

/** Anything that is not a string holds no setting. */
function textOf(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function listOf(values: unknown): string[] {
  if (!Array.isArray(values)) return [];

  const kept: string[] = [];
  for (const value of values) {
    const text = textOf(value);
    if (text !== "" && !kept.includes(text)) kept.push(text);
  }
  return kept;
}

function levelOf(value: unknown): Underline {
  const level = textOf(value);
  return (
    UNDERLINES.find((candidate) => candidate === level) ?? DEFAULTS.underline
  );
}

// Out of range is brought back to the nearest bound rather than dropped, because the value still
// says which end was wanted. Nothing is coerced: a value that is no number says nothing at all.
function secondsOf(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value))
    return DEFAULTS.idleSeconds;
  return Math.min(Math.max(value, MIN_IDLE_SECONDS), MAX_IDLE_SECONDS);
}
