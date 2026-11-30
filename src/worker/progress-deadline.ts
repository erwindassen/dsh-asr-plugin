/**
 * Stall detection for long-running legs.
 *
 * A long leg (one Worker run, one recording finalization, one OKF ingestion)
 * must not have a fixed wall-clock ceiling: a six-hour meeting may legitimately
 * take a long time to process. What must still be bounded is a leg that stops
 * making progress. A progress deadline is armed by evidence of work — a
 * protocol frame, a progress message, a written page — and is re-armed every
 * time new evidence arrives. It fires only after `idleMs` of silence without
 * any progress, so a leg that keeps working never expires.
 *
 * Callers that never report progress are still bounded: the window armed at
 * start fires after `idleMs` of total silence.
 */

/** Longest delay one `setTimeout` accepts; the stall window is re-armed after. */
const MAX_TIMER_MS = 2_147_483_647;

export interface ProgressDeadlineOptions {
  /** Injected monotonic clock in milliseconds, e.g. `performance.now`. */
  readonly now: () => number;
  /** Injected timer so a test can advance the window without real waiting. */
  readonly schedule?: (ms: number, fire: () => void) => () => void;
}

export interface ProgressDeadline {
  /** Record progress and re-arm the stall window. */
  report(): void;
  /** Stop the deadline; safe to call more than once. */
  cancel(): void;
  /**
   * Resolves `true` once the window fires without progress, `false` when the
   * deadline is cancelled first.
   */
  fired(): Promise<boolean>;
}

export function assertProgressWindow(idleMs: number): void {
  if (!Number.isSafeInteger(idleMs) || idleMs <= 0) {
    throw new TypeError("Progress stall window must be a positive integer");
  }
}

/**
 * Starts one progress deadline. `report` re-arms it; `fired` resolves after
 * `idleMs` without any report.
 */
export function startProgressDeadline(
  idleMs: number,
  options: ProgressDeadlineOptions,
): ProgressDeadline {
  assertProgressWindow(idleMs);
  const now = options.now;
  const schedule = options.schedule ?? ((ms: number, fire: () => void): (() => void) => {
    const timer = setTimeout(fire, ms);
    timer.unref?.();
    return () => clearTimeout(timer);
  });
  let settle: ((stalled: boolean) => void) | undefined;
  let cancelled = false;
  /** Absolute expiry of the current window. */
  let expiryAtMs = now() + idleMs;
  const fired = new Promise<boolean>((resolve) => { settle = resolve; });

  let cancelScheduled: (() => void) | undefined;
  const clear = (): void => {
    cancelScheduled?.();
    cancelScheduled = undefined;
  };

  const arm = (): void => {
    clear();
    if (cancelled) return;
    expiryAtMs = now() + idleMs;
    const step = (): void => {
      cancelScheduled = undefined;
      if (cancelled) return;
      // A long window may exceed one timer; re-arm until the clock reaches it.
      const remaining = expiryAtMs - now();
      if (remaining > 0) {
        cancelScheduled = schedule(Math.min(remaining, MAX_TIMER_MS), step);
        return;
      }
      cancelled = true;
      settle?.(true);
      settle = undefined;
    };
    cancelScheduled = schedule(Math.min(idleMs, MAX_TIMER_MS), step);
  };

  arm();
  return {
    report() {
      if (cancelled) return;
      // Silence is evaluated against the clock, not only against timers: a leg
      // whose deadline already passed fails instead of extending past it.
      if (now() >= expiryAtMs) {
        cancelled = true;
        clear();
        settle?.(true);
        settle = undefined;
        return;
      }
      arm();
    },
    cancel() {
      if (cancelled) return;
      cancelled = true;
      clear();
      settle?.(false);
      settle = undefined;
    },
    fired: () => fired,
  };
}

/**
 * Runs `operation` under a stall-only deadline: it fails with `error` when the
 * deadline fires, but a leg that keeps reporting progress is never cut short.
 * The deadline is cancelled when `operation` settles.
 */
export async function withStallDeadline<T>(
  deadline: ProgressDeadline,
  operation: Promise<T>,
  error: () => Error,
): Promise<T> {
  const stalled = deadline.fired().then((fired) => fired);
  try {
    const outcome = await Promise.race([
      operation.then((value) => ({ ok: true as const, value })),
      stalled.then((didStall) => ({ ok: false as const, didStall })),
    ]);
    if (!outcome.ok) {
      if (outcome.didStall) throw error();
      return await operation;
    }
    return outcome.value;
  } finally {
    deadline.cancel();
  }
}
