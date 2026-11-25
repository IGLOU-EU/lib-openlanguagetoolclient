// SPDX-License-Identifier: LGPL-3.0-or-later
// Copyright (C) 2026 Adrien Kara

// The contract: all an add-on implements for the library to check one of its documents. Every
// member is required, so a function added to the library that needs more of the add-on adds a member
// here, and an add-on that does not implement it no longer compiles.

import type { Reading } from "./blocks.js";
import type { PassState, Picture, Replacement } from "./document-check.js";
import type { CheckResult, Failure, ServerConfig } from "./languagetool.js";
import type { AddressProblem } from "./settings.js";

/** Where the check of a document stands. */
export type Activity = "checking" | PassState;

export interface Status {
  /** What is wrong with the address of the server. While there is a problem, nothing is sent. */
  readonly problem: AddressProblem | null;
  readonly activity: Activity;
  /**
   * Why the last pass failed. It stays known while the next pass runs, so it speaks of the status
   * only while the activity is failed.
   */
  readonly failure: Failure | null;
  /** The language in force: forced, set or learned from the server. */
  readonly language: string | null;
}

/** The host as a session sees it: one document, the server, the settings, and what is drawn. */
export interface Host {
  /**
   * The text of the document as it stands, and where its prose is. Called at every pass, for every
   * picture, and before a correction is written. For one text it answers the same blocks, since
   * what is drawn from them is kept for as long as the text is the same. Never throws.
   */
  read(): Reading;

  /**
   * Sends a text to the server and answers what it said. Where the add-on can reach the server, it
   * is the check of the library over the add-on's transport. Elsewhere it is a message to the part
   * of the add-on that can, hence plain data both ways. Called during a pass, one request at a
   * time. A rejection is taken for an unreachable server, so it never needs catching.
   */
  check(text: string, config: ServerConfig): Promise<CheckResult>;

  /**
   * The stored settings, raw, in whatever shape the store holds them. The library validates them,
   * the host never does. Called when the session is made and when the host says they changed.
   * Never throws.
   */
  settings(): unknown;

  /**
   * Draws the mistakes of the text as it stands, with the status. Called after a pass, after a
   * correction, and when the check starts over, which shows no mistake so that what was drawn
   * comes off. The offsets count in the text of the picture. Never throws.
   */
  show(picture: Picture, status: Status): void;

  /**
   * Says where the check stands when the status alone moved: a pass was just asked for. Apart from
   * show because a keystroke must not cost a reading of the document, so no picture is made for it.
   * Never throws.
   */
  report(status: Status): void;

  /**
   * Replaces a span of the text, counted in the text read just before. Called only once the text
   * was found to still hold what the correction replaces. Resolves to false when nothing was
   * written, and a rejection counts as nothing written.
   */
  write(replacement: Replacement): Promise<boolean>;
}
