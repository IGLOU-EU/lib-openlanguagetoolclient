// SPDX-License-Identifier: LGPL-3.0-or-later
// Copyright (C) 2026 Adrien Kara

// Puts the check on the rhythm of writing: one pass once the keys stop, never two at once. A pass
// ends by pruning the cache against the blocks it saw, so an older pass finishing last would drop
// what a newer one has just filed.

export interface SchedulerOptions<Handle> {
  run: () => void | Promise<void>;
  /** Milliseconds of quiet before a run. */
  delay: number;
  // The timers are handed in rather than taken from the global, so that a test owns the clock
  // instead of waiting for it, and the library keeps no clock of its own.
  setTimer: (callback: () => void, ms: number) => Handle;
  clearTimer: (handle: Handle) => void;
}

export interface Scheduler {
  /** Runs once the requests have stopped coming for `delay`. */
  request: () => void;
  /** Runs without waiting, or right after the run in flight. */
  runNow: () => void;
}

export function createScheduler<Handle>({
  run,
  delay,
  setTimer,
  clearTimer,
}: SchedulerOptions<Handle>): Scheduler {
  let timer: Handle | null = null;
  let running = false;
  let again = false;

  const cancel = (): void => {
    if (timer === null) return;
    clearTimer(timer);
    timer = null;
  };

  // The requests that arrive during a run are worth a single further one: they all ask for the
  // same thing, the state of the text once it stops moving.
  const loop = async (): Promise<void> => {
    running = true;
    do {
      again = false;
      try {
        await run();
      } catch {
        // A run that failed must not take the ones after it down, and the caller reports its own
        // failures.
      }
    } while (again);
    running = false;
  };

  const fire = (): void => {
    if (running) {
      again = true;
      return;
    }
    void loop();
  };

  return {
    request: () => {
      cancel();
      timer = setTimer(() => {
        timer = null;
        fire();
      }, delay);
    },
    runNow: () => {
      cancel();
      fire();
    },
  };
}
