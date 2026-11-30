import type { ManagedAudioStore } from "../storage/managed-audio-store.js";
import type { CommitTranscriptResult, MeetingRepository } from "../storage/meeting-repository.js";
import type { RecordingWorkerSession } from "../recording/worker-client.js";
import { type ProgressDeadline } from "../worker/progress-deadline.js";
/**
 * Longest silence tolerated while the recording finalization leg runs. It is
 * re-armed by Worker progress (revision and warning frames) and by successful
 * promotion/commit steps, so a long recording is bounded only by the absence
 * of progress. It is never a ceiling on how long finalizing may take.
 */
export declare const RECORDING_FINALIZATION_STALL_TIMEOUT_MS = 60000;
export interface RecordingFinalizationIdentity {
    readonly baseVersion: number;
    readonly captureEndUs: number;
    readonly meetingId: string;
    readonly recordingEndedAtMs: number;
    /** Captured pause total; omitted when the meeting never paused. */
    readonly pausedMs?: number;
    readonly requestId: string;
    readonly runId: string;
}
export interface RecordingFinalizationDependencies {
    readonly audioStore: ManagedAudioStore;
    readonly engineFingerprint: string;
    readonly monotonicNow?: () => number;
    readonly now: () => number;
    readonly repository: MeetingRepository;
    readonly worker: RecordingWorkerSession;
}
/** One progress event for the finalization leg, fed by the Worker session. */
export interface RecordingFinalizationProgress {
    subscribe(listener: () => void): () => void;
}
export interface FinalizeRecordingRunInput {
    readonly dependencies: RecordingFinalizationDependencies;
    readonly identity: RecordingFinalizationIdentity;
    /** Optional source of Worker progress; re-arms the stall window. */
    readonly progress?: RecordingFinalizationProgress;
}
export declare class RecordingFinalizationError extends Error {
    readonly code: string;
    constructor(code: string, options?: ErrorOptions);
}
/**
 * Creates the stall deadline for one finalization leg. Each call to the returned
 * `subscribe` (one Worker progress event) re-arms the window.
 */
export declare function recordingFinalizationDeadline(monotonicNow: () => number): ProgressDeadline;
/**
 * Runs the finalization leg under one progress deadline. A fired deadline maps
 * to `WORKER_TIMEOUT`; a leg that keeps reporting progress is never cut short.
 */
export declare function waitForRecordingFinalization<T>(operation: Promise<T>, deadline: ProgressDeadline): Promise<T>;
export declare function finalizeRecordingRun(input: FinalizeRecordingRunInput): Promise<CommitTranscriptResult>;
