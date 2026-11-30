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
export declare function assertProgressWindow(idleMs: number): void;
/**
 * Starts one progress deadline. `report` re-arms it; `fired` resolves after
 * `idleMs` without any report.
 */
export declare function startProgressDeadline(idleMs: number, options: ProgressDeadlineOptions): ProgressDeadline;
/**
 * Runs `operation` under a stall-only deadline: it fails with `error` when the
 * deadline fires, but a leg that keeps reporting progress is never cut short.
 * The deadline is cancelled when `operation` settles.
 */
export declare function withStallDeadline<T>(deadline: ProgressDeadline, operation: Promise<T>, error: () => Error): Promise<T>;
