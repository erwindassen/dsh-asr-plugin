import type { JobOutputSource } from "@deepseek-ai/dsh-jobs";
import type { ProcessingIdentity } from "../assets/processing-identity.js";
import type { JobHooks } from "@deepseek-ai/dsh-jobs";
import type { RecordingAudioLayout, ManagedAudioStore } from "../storage/managed-audio-store.js";
import type { MeetingRepository } from "../storage/meeting-repository.js";
import type { DraftTranscriptSnapshot, RecordingProgressMessage, RecordingWarningMessage } from "./worker-types.js";
import type { RecordingWorkerSession } from "./worker-client.js";
export type RecordingHelperTrackState = "off" | "starting" | "on" | "failed";
export type RecordingTrack = "mic" | "system";
export type RecordingSessionPhase = "starting" | "recording" | "paused" | "finalizing" | "completed" | "empty" | "partial" | "failed" | "cancelled";
export interface RecordingHelperTrackSnapshot {
    readonly errorCode: string | null;
    readonly requested: boolean;
    readonly state: RecordingHelperTrackState;
}
export interface RecordingHelperSnapshot {
    readonly captureEndUs: number;
    readonly mic: RecordingHelperTrackSnapshot;
    readonly system: RecordingHelperTrackSnapshot;
}
export interface RecordingHelperSession {
    readonly completion: Promise<void>;
    snapshot(): RecordingHelperSnapshot;
    setTrack(track: RecordingTrack, requested: boolean): Promise<RecordingHelperSnapshot>;
    pause(): Promise<RecordingHelperSnapshot>;
    resume(): Promise<RecordingHelperSnapshot>;
    stop(): Promise<RecordingHelperSnapshot>;
    terminate(): Promise<void>;
}
export interface RecordingSessionHelperFactory {
    start(input: {
        readonly layout: RecordingAudioLayout;
        readonly meetingId: string;
        readonly signal: AbortSignal;
    }): Promise<RecordingHelperSession>;
}
export interface RecordingSessionWorkerFactory {
    start(input: {
        readonly layout: RecordingAudioLayout;
        readonly meetingId: string;
        /**
         * Draft revisions and warnings prove the Worker is alive during capture,
         * so they also re-arm a finalization window that is already open.
         */
        readonly onRevision?: (snapshot: DraftTranscriptSnapshot) => void;
        readonly onWarning: (warning: RecordingWarningMessage) => void;
        /**
         * Liveness frames from the finalization leg. Optional so an existing
         * factory implementation keeps working; the session then simply has no
         * finalization heartbeat to re-arm its stall window with.
         */
        readonly onProgress?: (message: RecordingProgressMessage) => void;
        readonly runId: string;
        readonly signal: AbortSignal;
    }): Promise<RecordingWorkerSession>;
}
export interface RecordingSessionIdentity {
    readonly baseVersion: number;
    readonly meetingId: string;
    readonly requestMonotonicMs: number;
    readonly requestWallClockMs: number;
    readonly requestId: string;
    readonly runId: string;
    readonly title: string;
}
export interface RecordingSessionDependencies {
    readonly processingIdentity?: ProcessingIdentity;
    readonly audioStore: ManagedAudioStore;
    readonly engineFingerprint: string;
    readonly helper: RecordingSessionHelperFactory;
    readonly monotonicNow?: () => number;
    readonly now: () => number;
    readonly repository: MeetingRepository;
    readonly worker: RecordingSessionWorkerFactory;
}
export interface RecordingTrackView {
    readonly errorCode: string | null;
    readonly requested: boolean;
    readonly state: "off" | "on" | "failed";
}
export interface RecordingSessionView {
    readonly draftRevision: number;
    readonly draftStale: boolean;
    readonly errorCode: string | null;
    readonly finalizationMs: number | null;
    readonly jobId: string;
    readonly latestAudioAtMs: number | null;
    readonly latestDraftAtMs: number | null;
    readonly meetingId: string;
    readonly mic: RecordingTrackView;
    /** Total time this meeting spent paused; zero when it never paused. */
    readonly pausedMs: number;
    readonly phase: RecordingSessionPhase;
    readonly recordingEndedAtMs: number | null;
    readonly recordingElapsedMs: number | null;
    readonly recordingStartedAtMs: number | null;
    readonly durationMs: number | null;
    readonly resultStatus: "completed" | "empty" | "partial" | null;
    readonly system: RecordingTrackView;
    readonly transcriptVersion: number | null;
}
export declare class RecordingSessionError extends Error {
    readonly code: string;
    constructor(code: string, options?: ErrorOptions);
}
export declare class RecordingSession {
    readonly identity: RecordingSessionIdentity;
    private readonly dependencies;
    private readonly release;
    readonly hooks: JobHooks;
    readonly output: JobOutputSource;
    readonly meetingId: string;
    readonly runId: string;
    readonly started: Promise<RecordingSessionView>;
    private readonly abort;
    private readonly startedState;
    private readonly doneState;
    private cancelRequested;
    private commandTail;
    private finalizationMs;
    private helperSession;
    private initialization;
    private jobIdValue;
    private phase;
    /**
     * Pause accounting, in wall-clock milliseconds: `pausedMs` is the total of
     * the closed pause spans and `pausedSinceMs` the start of the open one.
     * Captured duration is wall time minus `pausedMs`, which is what every
     * elapsed and duration value in this session derives from.
     */
    private pausedMs;
    private pausedSinceMs;
    private recordingEndedAtMs;
    private recordingStartedAtMs;
    private durationMs;
    private settlement;
    private terminalErrorCode;
    private transcriptVersion;
    private resultStatus;
    private workerFailure;
    private workerLayout;
    private workerRestartAttempts;
    private workerRestarts;
    private workerSession;
    private readonly finalizationProgressListeners;
    private renderedProgress;
    private renderedProgressKey;
    private lastWorkerWarning;
    /**
     * Bridge from Worker activity to the finalization stall window. Every
     * revision and warning frame means the Worker is alive and moving, so the
     * window re-arms and a long recording is bounded only by silence.
     */
    private readonly finalizationProgress;
    constructor(identity: RecordingSessionIdentity, dependencies: RecordingSessionDependencies, release: (session: RecordingSession) => void);
    get jobId(): string | null;
    claim(): void;
    publish(jobId: string): void;
    snapshot(): DraftTranscriptSnapshot;
    view(): RecordingSessionView;
    setTrack(track: RecordingTrack, requested: boolean): Promise<RecordingSessionView>;
    /**
     * Freezes the recording clock. Pausing keeps the meeting, the transcript
     * version and the live draft engine: the Helper stops both tracks and stays
     * alive, the Worker keeps draining audio it already has, and `pausedMs`
     * grows so the elapsed clock stops without the meeting ending.
     */
    pause(): Promise<RecordingSessionView>;
    /** Resumes capture on the same meeting timeline. */
    resume(): Promise<RecordingSessionView>;
    stop(): Promise<RecordingSessionView>;
    private failStop;
    private initialize;
    private cancel;
    private linearizeFailure;
    private adoptTerminal;
    private settle;
    private startHelper;
    private observeHelper;
    private handleHelperFailure;
    private startWorker;
    private launchWorker;
    private installWorker;
    /** Re-arms every finalization stall window waiting on Worker activity. */
    private reportWorkerProgress;
    /**
     * Keeps the last distinct Worker warning so the job stream explains why the
     * draft stopped advancing. Repeats of the same code are not re-recorded: the
     * Worker re-publishes a condition while it persists, and copying each one
     * would rebuild the flood this task exists to remove.
     */
    private recordWorkerWarning;
    private observeWorker;
    private handleWorkerFailure;
    private finalWorker;
    /**
     * Finalizes one Worker session. When the first leg fails because the Worker
     * did not survive (a fresh Worker is needed), one replacement retries the
     * leg: the final cache is durable, so a replacement rebuilds the transcript
     * from disk instead of the meeting being lost to a dead Worker.
     */
    private runFinalization;
    private enqueue;
    private timestamp;
    private anchoredWallClock;
    /**
     * Captured duration: wall time since the meeting started, minus every paused
     * span. `endedAtMs` is the wall clock at which capture stopped; it is only a
     * cut-off, never a source of duration, so pausing never shortens or lengthens
     * the meeting.
     */
    private capturedDuration;
    private pausedTotal;
    /** Closes the open pause span so nothing after it counts as paused time. */
    private closePause;
    private recordingElapsed;
    private adoptRecordingFacts;
    private monotonicNow;
    private contentFreeView;
    /**
     * One line per real state change. The view carries a live elapsed clock and a
     * stale flag derived from wall time, so stringifying it on every poll would
     * append a differing line each time and fill the job stream with noise that
     * hides the frames that matter.
     */
    private jobProgressLine;
}
