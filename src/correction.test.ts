// SPDX-License-Identifier: LGPL-3.0-or-later
// Copyright (C) 2026 Adrien Kara

import { describe, expect, it } from "vitest";
import { isCorrection, isCount } from "./correction.js";

// An offset, a length or a row of the view counts something, so it is a whole number and never
// below zero, whatever arrived in its place.
describe("isCount", () => {
  it.each([0, 1, 41])("accepts %i", (value) => {
    expect(isCount(value)).toBe(true);
  });

  it.each([
    ["a negative number", -1],
    ["a fraction", 1.5],
    ["NaN", Number.NaN],
    ["an infinite number", Number.POSITIVE_INFINITY],
    ["a string of digits", "2"],
    ["a Number object", new Number(2)],
    ["true", true],
    ["null", null],
    ["undefined", undefined],
  ])("refuses %s", (_label, value) => {
    expect(isCount(value)).toBe(false);
  });
});

// A correction comes back as the argument of a command or in a message, which anything may send
// with anything, so nothing of it is taken on trust before it reaches a write.
describe("isCorrection", () => {
  const correction = {
    offset: 5,
    length: 6,
    expected: "manger",
    value: "mangé",
  };

  it("accepts a correction", () => {
    expect(isCorrection(correction)).toBe(true);
  });

  it("accepts a correction carrying fields of its own besides, whatever they hold", () => {
    // Where the document is and which version the offsets count in is the add-on's own addressing,
    // which it carries beside the correction and checks itself.
    expect(
      isCorrection({ ...correction, uri: "file:///notes.md", version: 3 }),
    ).toBe(true);
    expect(
      isCorrection({ ...correction, uri: 42, version: "3", place: null }),
    ).toBe(true);
  });

  it.each([
    ["undefined", undefined],
    ["null", null],
    ["a string", "file:///notes.md"],
    ["a number", 5],
    ["an array", [correction]],
  ])("refuses %s", (_label, value) => {
    expect(isCorrection(value)).toBe(false);
  });

  it.each(["offset", "length", "expected", "value"])(
    "refuses a correction without its %s",
    (field) => {
      const missing = Object.fromEntries(
        Object.entries(correction).filter(([key]) => key !== field),
      );

      expect(isCorrection(missing)).toBe(false);
    },
  );

  it.each([
    ["an offset that is a string", { offset: "5" }],
    ["a length that is a string", { length: "6" }],
    ["an expected text that is no string", { expected: 6 }],
    ["a value that is no string", { value: null }],
    ["an offset that is no integer", { offset: 5.5 }],
    ["a length that is NaN", { length: Number.NaN }],
    ["an infinite offset", { offset: Number.POSITIVE_INFINITY }],
    ["a negative offset", { offset: -1 }],
    ["a negative length", { length: -2 }],
  ])("refuses %s", (_label, change) => {
    expect(isCorrection({ ...correction, ...change })).toBe(false);
  });
});
