import { describe, expect, it } from "vitest";

import {
  WORKER_READY_TIMEOUT_MS,
  WORKER_RUN_STALL_TIMEOUT_MS,
  WORKER_TERMINATION_GRACE_MS,
  WORKER_TERMINATION_TIMEOUT_MS,
  WorkerRunStallPolicy,
} from "../../src/worker/timeouts.js";

function clock(startMs = 0): { now: () => number; advance: (ms: number) => void } {
  let at = startMs;
  return { now: () => at, advance: (ms) => { at += ms; } };
}

describe("Worker timeout policy", () => {
  it("冻结 READY 与进程树收敛 timeout", () => {
    expect(WORKER_READY_TIMEOUT_MS).toBe(30_000);
    expect(WORKER_TERMINATION_GRACE_MS).toBe(2_000);
    expect(WORKER_TERMINATION_TIMEOUT_MS).toBe(15_000);
  });

  it("bounds the run by silence, not by a wall-clock ceiling", () => {
    expect(WORKER_RUN_STALL_TIMEOUT_MS).toBe(10 * 60_000);
  });

  it("keeps an eight-hour run alive while frames keep arriving", () => {
    const time = clock();
    const policy = new WorkerRunStallPolicy({ now: time.now });
    const eightHoursMs = 8 * 60 * 60_000;
    // One frame every 30 s for eight hours: 960 frames.
    for (let elapsed = 0; elapsed < eightHoursMs; elapsed += 30_000) {
      time.advance(30_000);
      expect(time.now()).toBeLessThanOrEqual(policy.deadlineAtMs());
      policy.report();
    }
    expect(time.now()).toBe(eightHoursMs);
    expect(policy.progress.frames).toBe("960");
    expect(policy.progress.idleMs).toBe(0);
    expect(policy.deadlineAtMs()).toBe(eightHoursMs + WORKER_RUN_STALL_TIMEOUT_MS);
  });

  it("keeps a six-hour run alive with sparse progress frames once a minute", () => {
    const time = clock();
    const policy = new WorkerRunStallPolicy({ now: time.now });
    for (let minutes = 0; minutes < 6 * 60; minutes += 1) {
      time.advance(60_000);
      expect(time.now()).toBeLessThan(policy.deadlineAtMs());
      expect(policy.deadlineAtMs() - time.now()).toBe(9 * 60_000);
      policy.report();
    }
    expect(policy.progress.frames).toBe("360");
  });

  it("reports the remaining idle budget and accumulates idle time", () => {
    const time = clock(1_000);
    const policy = new WorkerRunStallPolicy({ now: time.now, windowMs: 60_000 });
    expect(policy.deadlineAtMs()).toBe(61_000);
    time.advance(45_000);
    expect(policy.progress).toEqual({ frames: "0", idleMs: 45_000 });
    policy.report();
    expect(policy.deadlineAtMs()).toBe(106_000);
    expect(policy.progress).toEqual({ frames: "1", idleMs: 0 });
  });

  it("rejects a progress report that arrives after the stall window closed", () => {
    const time = clock();
    const policy = new WorkerRunStallPolicy({ now: time.now, windowMs: 5_000 });
    time.advance(5_000);
    expect(() => policy.report()).toThrow("Worker stall window is invalid");
  });

  it("does not let a stalled Worker be revived for ever by near-deadline frames", () => {
    const time = clock();
    const policy = new WorkerRunStallPolicy({ now: time.now, windowMs: 1_000 });
    for (let index = 0; index < 64; index += 1) {
      time.advance(999);
      policy.report();
    }
    time.advance(999);
    expect(() => policy.report()).toThrow("Worker stall window is invalid");
  });

  it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
    "拒绝非法 stall 窗口 %s",
    (windowMs) => {
      expect(() => new WorkerRunStallPolicy({ now: clock().now, windowMs })).toThrow(
        "Worker stall window is invalid",
      );
    },
  );
});
