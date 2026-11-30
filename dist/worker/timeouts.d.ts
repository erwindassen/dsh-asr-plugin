export declare const WORKER_READY_TIMEOUT_MS = 30000;
export declare const WORKER_TERMINATION_GRACE_MS = 2000;
export declare const WORKER_TERMINATION_TIMEOUT_MS = 15000;
/**
 * A Worker run has no wall-clock ceiling: a long meeting may take a long time
 * to process. The run leg is bounded only by silence — this long without any
 * frame or progress message means the Worker stalled and the run fails with
 * `WORKER_TIMEOUT`. Every received message re-arms the stall window.
 */
export declare const WORKER_RUN_STALL_TIMEOUT_MS: number;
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
export declare class WorkerRunStallPolicy {
    private readonly windowMs;
    private readonly now;
    private frames;
    private lastProgressAtMs;
    private nearStallFrames;
    constructor(options: WorkerRunStallPolicyOptions);
    /** Record progress; any frame received from the Worker counts. */
    report(): void;
    /** Absolute deadline for the next expected frame. */
    deadlineAtMs(): number;
    get progress(): WorkerRunStallWindow;
}
