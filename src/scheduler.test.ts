// SPDX-License-Identifier: LGPL-3.0-or-later
// Copyright (C) 2026 Adrien Kara

import { afterEach, describe, expect, it, vi } from "vitest";
import { clock, escapes } from "../test/helpers.js";
import { createScheduler } from "./scheduler.js";

// No test here waits. The clock is a pair of fakes the test drives by hand, and run settles when
// the test says so, so the timing is decided by the test and not by the machine it runs on.

/** Any value does, the scheduler only passes it on to setTimer. */
const DELAY = 1000;

// The scheduler's continuations are microtasks, and how many links its promise chain holds is its
// own business, not the contract's. Draining a generous number of turns settles any chain.
const SETTLE_TURNS = 50;

/** Lets the scheduler finish everything it queued. */
async function settle(): Promise<void> {
  for (let turn = 0; turn < SETTLE_TURNS; turn += 1) await Promise.resolve();
  // Node reports an unhandled rejection only once the microtask queue is empty, so one turn of the
  // event loop is what makes an escaped one visible. A turn, not a delay.
  await new Promise<void>((resolve) => setImmediate(resolve));
}

interface Call {
  args: unknown[];
  resolve: () => void;
  reject: (reason: Error) => void;
}

/** The run the test settles by hand: one pending promise per call, in call order. */
function runner() {
  const calls: Call[] = [];

  return {
    calls,
    run(...args: unknown[]): Promise<void> {
      return new Promise((resolve, reject) => {
        calls.push({ args, resolve, reject });
      });
    },
    count(): number {
      return calls.length;
    },
    resolve(index = calls.length - 1): void {
      calls[index].resolve();
    },
    reject(index = calls.length - 1): void {
      calls[index].reject(new Error("check failed"));
    },
  };
}

/** A scheduler wired to a clock and a run the test drives. */
function schedulerOn(delay = DELAY) {
  const timers = clock();
  const check = runner();
  const scheduler = createScheduler({
    run: check.run,
    delay,
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
  });
  return { timers, check, scheduler };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("createScheduler", () => {
  it("reaches for no clock of its own", () => {
    // The library has no clock: the timers are handed in so a test owns them, and a real one armed
    // behind their back would fire on its own schedule.
    vi.useFakeTimers();
    const { timers, scheduler } = schedulerOn();

    scheduler.request();
    scheduler.runNow();
    scheduler.request();

    expect(vi.getTimerCount()).toBe(0);
    expect(timers.armed).toHaveLength(2);
  });

  it("offers request and runNow, and nothing else", () => {
    const { scheduler } = schedulerOn();

    expect(Object.keys(scheduler).sort()).toEqual(["request", "runNow"]);
    expect(typeof scheduler.request).toBe("function");
    expect(typeof scheduler.runNow).toBe("function");
  });

  it("arms one timer for exactly the delay on request, and runs nothing by itself", async () => {
    const { timers, check, scheduler } = schedulerOn();

    scheduler.request();

    expect(timers.delays()).toEqual([DELAY]);
    expect(timers.cleared).toEqual([]);
    expect(check.count()).toBe(0);

    // Nor does it run later: without a firing there is no run at all.
    await settle();

    expect(check.count()).toBe(0);
  });

  it("passes the delay on as it was given, zero included", () => {
    const { timers, scheduler } = schedulerOn(0);

    scheduler.request();

    expect(timers.delays()).toEqual([0]);
  });

  it("cancels the first timer and arms another on a second request", async () => {
    const { timers, check, scheduler } = schedulerOn();

    scheduler.request();
    scheduler.request();

    expect(timers.armed).toHaveLength(2);
    expect(timers.cleared).toEqual([timers.armed[0].handle]);
    expect(timers.cancelled(0)).toBe(true);
    expect(timers.cancelled(1)).toBe(false);
    expect(timers.delays()).toEqual([DELAY, DELAY]);
    expect(check.count()).toBe(0);

    // Typing again pushes the check back: it happens once, late, not twice.
    timers.fire(1);
    await settle();

    expect(check.count()).toBe(1);
  });

  it("yields a single run for ten requests inside the delay window", async () => {
    const { timers, check, scheduler } = schedulerOn();

    for (let typed = 0; typed < 10; typed += 1) scheduler.request();

    expect(timers.armed).toHaveLength(10);
    expect(
      timers.armed.map((_timer, index) => timers.cancelled(index)),
    ).toEqual([true, true, true, true, true, true, true, true, true, false]);
    expect(check.count()).toBe(0);

    timers.fire();
    await settle();

    expect(check.count()).toBe(1);
  });

  it("calls run once, with no argument, when the timer fires", async () => {
    const { timers, check, scheduler } = schedulerOn();

    scheduler.request();
    timers.fire();
    await settle();

    expect(check.count()).toBe(1);
    expect(check.calls[0].args).toEqual([]);
  });

  it("cancels the pending timer on runNow and runs without going through the delay", async () => {
    const { timers, check, scheduler } = schedulerOn();

    scheduler.request();
    scheduler.runNow();
    await settle();

    // Nothing fired and no second timer was armed, so the run owes nothing to the delay.
    expect(check.count()).toBe(1);
    expect(timers.cancelled(0)).toBe(true);
    expect(timers.armed).toHaveLength(1);
  });

  it("runs on runNow with nothing pending, and cancels nothing that does not exist", async () => {
    const { timers, check, scheduler } = schedulerOn();

    scheduler.runNow();
    await settle();

    expect(check.count()).toBe(1);
    expect(timers.cleared).toEqual([]);
    expect(timers.armed).toEqual([]);
  });

  it("starts no second run on a firing during a run in flight", async () => {
    const { timers, check, scheduler } = schedulerOn();

    scheduler.request();
    timers.fire();
    await settle();

    expect(check.count()).toBe(1);

    // The writer types again and stops again while the first check is still out.
    scheduler.request();
    timers.fire();
    await settle();

    expect(timers.armed).toHaveLength(2);
    expect(check.count()).toBe(1);
  });

  it("starts no second run on runNow during a run in flight either", async () => {
    const { check, scheduler } = schedulerOn();

    scheduler.runNow();
    await settle();

    expect(check.count()).toBe(1);

    scheduler.runNow();
    await settle();

    expect(check.count()).toBe(1);

    check.resolve(0);
    await settle();

    expect(check.count()).toBe(2);
  });

  it("starts exactly one more run, not three, for three firings during one run", async () => {
    const { timers, check, scheduler } = schedulerOn();

    scheduler.request();
    timers.fire();
    await settle();

    for (let typed = 0; typed < 3; typed += 1) {
      scheduler.request();
      timers.fire();
    }
    await settle();

    expect(timers.armed).toHaveLength(4);
    expect(check.count()).toBe(1);

    check.resolve(0);
    await settle();

    expect(check.count()).toBe(2);
  });

  it("runs nothing after the remembered run settles, until the next request", async () => {
    const { timers, check, scheduler } = schedulerOn();

    scheduler.request();
    timers.fire();
    await settle();

    for (let typed = 0; typed < 3; typed += 1) {
      scheduler.request();
      timers.fire();
    }
    check.resolve(0);
    await settle();

    expect(check.count()).toBe(2);

    check.resolve(1);
    await settle();

    expect(check.count()).toBe(2);

    // The writer types again: the scheduler is free and serves it.
    scheduler.request();
    timers.fire();
    await settle();

    expect(check.count()).toBe(3);
  });

  it("lets a rejected run escape nowhere, and still serves the next request", async () => {
    const escaped = escapes();
    const { timers, check, scheduler } = schedulerOn();

    scheduler.request();
    timers.fire();
    await settle();
    check.reject(0);
    await settle();

    expect(escaped).toEqual([]);

    scheduler.request();
    timers.fire();
    await settle();

    expect(check.count()).toBe(2);
  });

  it("still lets the firing remembered behind a rejected run happen", async () => {
    const escaped = escapes();
    const { timers, check, scheduler } = schedulerOn();

    scheduler.request();
    timers.fire();
    await settle();

    scheduler.request();
    timers.fire();
    await settle();

    expect(check.count()).toBe(1);

    check.reject(0);
    await settle();

    expect(check.count()).toBe(2);
    expect(escaped).toEqual([]);
  });

  it("settles a run that returns no promise like any other", async () => {
    // run may return a promise, it does not have to.
    const timers = clock();
    let calls = 0;
    const scheduler = createScheduler({
      run: () => {
        calls += 1;
      },
      delay: DELAY,
      setTimer: timers.setTimer,
      clearTimer: timers.clearTimer,
    });

    scheduler.request();
    timers.fire();
    await settle();

    expect(calls).toBe(1);

    scheduler.request();
    timers.fire();
    await settle();

    expect(calls).toBe(2);
  });

  it("shares no state between two schedulers side by side", async () => {
    const first = schedulerOn(500);
    const second = schedulerOn(1500);

    first.scheduler.request();

    expect(first.timers.delays()).toEqual([500]);
    expect(second.timers.delays()).toEqual([]);

    first.timers.fire();
    await settle();

    expect(first.check.count()).toBe(1);
    expect(second.check.count()).toBe(0);

    // The first run is still in flight, and it gates its own scheduler alone.
    second.scheduler.request();
    second.timers.fire();
    await settle();

    expect(second.check.count()).toBe(1);
    expect(first.check.count()).toBe(1);

    second.check.resolve(0);
    await settle();

    expect(first.check.count()).toBe(1);
    expect(second.check.count()).toBe(1);
  });
});
