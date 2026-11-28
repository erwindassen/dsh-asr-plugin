import { describe, expect, it, vi } from "vitest";

import {
  startProgressDeadline,
  withStallDeadline,
} from "../../src/worker/progress-deadline.js";

describe("progress deadline", () => {
  it("keeps a leg alive across a two-hour run that never goes quiet", async () => {
    vi.useFakeTimers();
    try {
      let onFire: (() => void) | undefined;
      let clock = 0;
      const deadline = startProgressDeadline(1_000, {
        now: () => clock,
        schedule: (ms, fire) => {
          const timer = setTimeout(() => { onFire = fire; }, ms);
          return () => clearTimeout(timer);
        },
      });
      // Two simulated hours, one report every window quarter.
      for (let index = 0; index < (2 * 60 * 60 * 1_000) / 250; index += 1) {
        clock += 250;
        await vi.advanceTimersByTimeAsync(250);
        deadline.report();
      }
      expect(onFire).toBeUndefined();
      // Once the reports stop, the window closes and the leg fails.
      clock += 1_000;
      await vi.advanceTimersByTimeAsync(1_000);
      expect(onFire).toBeTypeOf("function");
      onFire?.();
      await expect(deadline.fired()).resolves.toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("fires a leg that never reports progress", async () => {
    vi.useFakeTimers();
    try {
      const deadline = startProgressDeadline(500, { now: () => Date.now() });
      await vi.advanceTimersByTimeAsync(500);
      await expect(deadline.fired()).resolves.toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops firing once cancelled", async () => {
    vi.useFakeTimers();
    try {
      const deadline = startProgressDeadline(500, { now: () => Date.now() });
      deadline.cancel();
      deadline.report();
      await vi.advanceTimersByTimeAsync(5_000);
      await expect(deadline.fired()).resolves.toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("rejects non-positive or non-integer windows", () => {
    expect(() => startProgressDeadline(0, { now: () => 0 })).toThrow(TypeError);
    expect(() => startProgressDeadline(-1, { now: () => 0 })).toThrow(TypeError);
    expect(() => startProgressDeadline(1.5, { now: () => 0 })).toThrow(TypeError);
  });
});

describe("withStallDeadline", () => {
  it("returns the operation result and cancels the deadline", async () => {
    const deadline = startProgressDeadline(1_000, { now: () => 0 });
    await expect(withStallDeadline(deadline, Promise.resolve("done"), () => new Error("stalled")))
      .resolves.toBe("done");
    await expect(deadline.fired()).resolves.toBe(false);
  });

  it("fails the leg when the window closes before the operation settles", async () => {
    vi.useFakeTimers();
    try {
      const deadline = startProgressDeadline(100, { now: () => Date.now() });
      const outcome = withStallDeadline(
        deadline,
        new Promise<string>(() => {}),
        () => new Error("stalled"),
      );
      const assertion = expect(outcome).rejects.toThrow("stalled");
      await vi.advanceTimersByTimeAsync(100);
      await assertion;
    } finally {
      vi.useRealTimers();
    }
  });

  it("still settles a cancelled operation instead of hanging", async () => {
    const deadline = startProgressDeadline(1_000, { now: () => 0 });
    deadline.cancel();
    await expect(withStallDeadline(deadline, Promise.resolve(42), () => new Error("stalled")))
      .resolves.toBe(42);
  });
});
