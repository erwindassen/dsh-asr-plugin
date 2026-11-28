export const WORKER_READY_TIMEOUT_MS = 30_000;
export const WORKER_TERMINATION_GRACE_MS = 2_000;
export const WORKER_TERMINATION_TIMEOUT_MS = 15_000;

/**
 * A Worker run has no wall-clock ceiling: a long meeting may take a long time
 * to process. The run leg is bounded only by silence — this long without any
 * frame or progress message means the Worker stalled and the run fails with
 * `WORKER_TIMEOUT`. Every received message re-arms the stall window.
 */
export const WORKER_RUN_STALL_TIMEOUT_MS = 10 * 60_000;

/**
 * Consecutive run frames that may each arrive at most 1 ms before the window
 * closes before the stall window is treated as a clock that is not advancing.
 * Bounded so a stalled Worker still terminates.
 */
const MAX_CONSECUTIVE_NEAR_STALL_FRAMES = 64;
const NEAR_STALL_MARGIN_MS = 1;

export interface WorkerRunStallWindow {
  /** Frames counted so far, as a decimal string. */
  readonly frames: string;
  readonly idleMs: number;
}

export interface WorkerRunStallPolicyOptions {
  /** Monotonic clock in milliseconds, e.g. `performance.now`. */
  readonly now: () => number;
  readonly windowMs?: number;
}

export class WorkerRunStallPolicy {
  private readonly windowMs: number;
  private readonly now: () => number;
  private frames = 0;
  private lastProgressAtMs: number;
  private nearStallFrames = 0;

  constructor(options: WorkerRunStallPolicyOptions) {
    this.windowMs = options.windowMs ?? WORKER_RUN_STALL_TIMEOUT_MS;
    if (!Number.isSafeInteger(this.windowMs) || this.windowMs <= 0) {
      throw new TypeError("Worker stall window is invalid");
    }
    this.now = options.now;
    this.lastProgressAtMs = options.now();
  }

  /** Record progress; any frame received from the Worker counts. */
  report(): void {
    const at = this.now();
    const idle = at - this.lastProgressAtMs;
    if (idle >= this.windowMs) {
      throw new TypeError("Worker stall window is invalid");
    }
    this.nearStallFrames = idle >= this.windowMs - NEAR_STALL_MARGIN_MS
      ? this.nearStallFrames + 1
      : 0;
    if (this.nearStallFrames > MAX_CONSECUTIVE_NEAR_STALL_FRAMES) {
      throw new TypeError("Worker stall window is invalid");
    }
    this.frames += 1;
    this.lastProgressAtMs = at;
  }

  /** Absolute deadline for the next expected frame. */
  deadlineAtMs(): number {
    return this.lastProgressAtMs + this.windowMs;
  }

  get progress(): WorkerRunStallWindow {
    return { frames: String(this.frames), idleMs: Math.max(0, this.now() - this.lastProgressAtMs) };
  }
}
