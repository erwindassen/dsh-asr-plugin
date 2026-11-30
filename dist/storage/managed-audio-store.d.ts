import { type AudioConversionSubprocess, type NormalizedAudio } from "../audio/managed-audio-normalizer.js";
import { type AudioSourceFormat } from "../audio/source-format.js";
import { type RecoveredRecordingAudio } from "../audio/recording-audio-recovery.js";
import { type RecordingAudioCandidateClaim, type PromotedRecordingAudio } from "../audio/recording-audio-candidate.js";
import { type RecordingAudioLayout } from "./managed-audio-paths.js";
import type { MeetingOrigin } from "./types.js";
export type ManagedAudioSubprocess = AudioConversionSubprocess;
export interface ManagedSource {
    readonly sourceFormat: AudioSourceFormat;
    readonly sourcePath: string;
    readonly sourceSha256: string;
    readonly sourceSizeBytes: number;
}
export interface VerifiedAudioInput {
    readonly sourceFormat: AudioSourceFormat;
    readonly sourceName: string;
    readonly sourceSizeBytes: number;
    close(): Promise<void>;
    persist(meetingId: string): Promise<ManagedSource>;
}
/** What the managed store holds for one meeting; never carries a path. */
export interface ManagedAudioPresence {
    readonly present: boolean;
    readonly sizeBytes: number;
    /** `true` only for stored audio that is still the source of its transcript. */
    readonly removable: boolean;
}
export interface ManagedAudioStore {
    assertManagedSource(meetingId: string, sourceFormat: AudioSourceFormat, origin: MeetingOrigin): Promise<void>;
    cleanupAllWork(): Promise<void>;
    cleanupWork(meetingId: string): Promise<void>;
    /**
     * Size of the meeting's managed tree and whether its bytes still back a
     * transcript. `removable` is false while nothing is stored or while a run
     * still records into the tree, so a caller cannot free live audio.
     */
    inspect(meetingId: string, options?: {
        readonly active?: boolean;
    }): Promise<ManagedAudioPresence>;
    /**
     * Irreversible removal of the meeting's managed tree. The SQLite rows are
     * untouched; recording that the audio is gone is the caller's transaction.
     */
    removeAudio(meetingId: string): Promise<{
        readonly freedBytes: number;
    }>;
    deleteMeeting(meetingId: string): Promise<{
        readonly freedBytes: number;
    }>;
    normalize(meetingId: string, sourceFormat: AudioSourceFormat, signal?: AbortSignal): Promise<NormalizedAudio>;
    openInput(inputPath: string): Promise<VerifiedAudioInput>;
    prepareRecording(meetingId: string): Promise<RecordingAudioLayout>;
    promoteRecordingCandidate(meetingId: string, candidate: RecordingAudioCandidateClaim, signal?: AbortSignal): Promise<PromotedRecordingAudio>;
    recoverRecording(meetingId: string, maximumDurationMs?: number): Promise<RecoveredRecordingAudio>;
    prepareRetranscription(meetingId: string, sourceFormat: AudioSourceFormat, origin: MeetingOrigin, signal?: AbortSignal): Promise<NormalizedAudio>;
}
/**
 * Creates one directory entry at `destinationPath` that names the same inode as
 * the verified input at `sourcePath`, like `link(2)`. It must never remove or
 * change the source entry.
 */
export type LinkVerifiedAudio = (sourcePath: string, destinationPath: string) => Promise<void>;
export interface ManagedAudioStoreOptions {
    readonly capacityBytes?: (dataRoot: string) => Promise<bigint>;
    readonly conversionDeadline?: () => AbortSignal;
    readonly dataRoot: string;
    /** Defaults to `fs.promises.link`; tests inject failures such as `EXDEV`. */
    readonly linkSource?: LinkVerifiedAudio;
    readonly subprocess: ManagedAudioSubprocess;
}
export declare function openManagedAudioStore(options: ManagedAudioStoreOptions): Promise<ManagedAudioStore>;
export { ManagedAudioError } from "../audio/managed-audio-error.js";
export type { ManagedAudioErrorCode } from "../audio/managed-audio-error.js";
export type { RecoveredRecordingAudio } from "../audio/recording-audio-recovery.js";
export type { RecordingAudioLayout } from "./managed-audio-paths.js";
