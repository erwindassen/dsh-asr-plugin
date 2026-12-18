import type { RecordingPermissions } from "./permission-contract.js";
import type { ModelDownloadStatus } from "../assets/model-download-contract.js";
import type { ModelSettingsStatus } from "../assets/model-settings-contract.js";
import type { AppleSpeechInstallResult, AppleSpeechLocaleStatus } from "../apple-speech/locale-contract.js";
export declare const RECORDING_RPC_CHANNEL = "/dsh-asr-recording";
export declare const RECORDING_RPC_ENDPOINTS: readonly ["state", "control", "references/candidates", "references/resolve", "models/status", "models/prepare", "models/download/status", "models/download/start", "models/download/cancel", "permissions/status", "permissions/test", "permissions/open-settings", "devices/list", "transcripts/export", "transcripts/choose-directory", "transcripts/speaker-names", "transcripts/save-speaker-names", "okf/choose-directory", "meetings/list", "meetings/transcript", "meetings/audio/reveal", "meetings/audio/delete", "meetings/delete", "meetings/sync", "meetings/import", "okf/ingest", "okf/ingest/status", "apple-speech/locales", "apple-speech/install"];
export type RecordingRpcEndpoint = (typeof RECORDING_RPC_ENDPOINTS)[number];
export type RecordingRpcPhase = "starting" | "recording" | "paused" | "finalizing" | "completed" | "empty" | "partial" | "failed" | "cancelled";
export type MeetingReferenceRpcPhase = RecordingRpcPhase | "processing";
export interface RecordingRpcTrack {
    readonly errorCode: string | null;
    readonly requested: boolean;
    readonly state: "off" | "on" | "failed";
}
export interface RecordingRpcSegment {
    readonly endMs: number;
    readonly seq: number;
    readonly speakerLabel: string | null;
    readonly startMs: number;
    readonly text: string;
}
export interface RecordingRpcView {
    readonly draftRevision: number;
    readonly draftStale: boolean;
    readonly errorCode: string | null;
    readonly finalizationMs: number | null;
    readonly jobId: string;
    readonly latestAudioAtMs: number | null;
    readonly latestDraftAtMs: number | null;
    readonly meetingId: string;
    readonly mic: RecordingRpcTrack;
    readonly phase: RecordingRpcPhase;
    readonly recordingEndedAtMs: number | null;
    readonly recordingElapsedMs: number | null;
    readonly recordingStartedAtMs: number | null;
    /** Captured audio, pause-aware: the wall clock minus time spent paused. */
    readonly durationMs: number | null;
    /** Total time the current meeting spent paused, 0 when it never paused. */
    readonly pausedMs: number;
    readonly resultStatus: "completed" | "empty" | "partial" | null;
    readonly system: RecordingRpcTrack;
    readonly transcriptVersion: number | null;
}
export interface RecordingRpcStateValue {
    readonly hasRecordingHistory: boolean;
    readonly preview: readonly RecordingRpcSegment[];
    readonly recording: RecordingRpcView | null;
}
export interface TranscriptExportRpcPayload {
    readonly destination: "default" | "choose";
    readonly directory?: string;
    readonly format: "md" | "txt" | "srt" | "vtt";
    readonly include_speakers: boolean;
    readonly include_timestamps: boolean;
    readonly meeting_id: string;
    readonly speaker_names?: Readonly<Record<string, string>>;
}
export interface SpeakerNamesRpcPayload {
    readonly meeting_id: string;
}
export interface SpeakerNamesRpcValue {
    readonly speaker_names: Readonly<Record<string, string>>;
}
export interface SaveSpeakerNamesRpcPayload {
    readonly meeting_id: string;
    readonly speaker_names: Readonly<Record<string, string>>;
}
export interface TranscriptExportRpcValue {
    readonly bytes: number;
    readonly format: "md" | "txt" | "srt" | "vtt";
    readonly meeting_id: string;
    readonly output_path: string;
    readonly segment_count: number;
    readonly transcript_version: number;
}
export interface RecordingRpcControlPayload {
    readonly action: "start" | "pause" | "resume" | "stop" | "mic_on" | "mic_off" | "system_on" | "system_off";
    readonly meeting_id?: string;
    readonly title?: string;
}
export interface MeetingReferenceRpcCandidate {
    readonly meeting_id: string;
    readonly label: string;
    readonly origin: "import" | "recording";
    readonly phase: MeetingReferenceRpcPhase;
    readonly started_at: string | null;
    readonly created_at: string;
    readonly recording_elapsed_ms: number | null;
    readonly duration_ms: number | null;
}
export interface MeetingReferenceRpcCandidatesPayload {
    readonly session_id: string;
    readonly locale: string;
    readonly query?: string;
}
export interface MeetingReferenceRpcResolvePayload {
    readonly locale: string;
    readonly meeting_id: string;
}
export interface AudioDeviceRpcEntry {
    readonly uid: string;
    readonly name: string;
    readonly input_channels: number;
    readonly output_channels: number;
    readonly default_input: boolean;
    readonly default_output: boolean;
}
export interface AudioDeviceInventoryRpc {
    readonly default_input_uid: string | null;
    readonly default_output_uid: string | null;
    readonly devices: readonly AudioDeviceRpcEntry[];
}
/** One stored meeting the panel can load into its draft view. */
export interface StoredMeetingRpcEntry {
    readonly meeting_id: string;
    readonly title: string;
    readonly started_at: string | null;
    /** Captured audio, pause-aware. */
    readonly duration_ms: number | null;
    readonly transcript_version: number;
    readonly status: "completed" | "partial";
    /** Version the browser already knows is in the knowledge base, or null. */
    readonly ingested_transcript_version: number | null;
    /** Transcription is running for this meeting right now. */
    readonly transcribing: boolean;
    /** Capture for this meeting is in progress right now. */
    readonly recording: boolean;
    readonly audio: StoredMeetingAudioRpc;
    readonly ingestion: StoredMeetingIngestionRpc;
}
/**
 * Audio presence, computed on the host: a path never crosses the RPC boundary.
 * `present` is false once the managed file is gone.
 */
export interface StoredMeetingAudioRpc {
    readonly present: boolean;
    /** Size of the managed audio in bytes, 0 when it is gone. */
    readonly size_bytes: number;
    /** False when this meeting has no audio the panel may delete. */
    readonly removable: boolean;
}
/** The panel's summary of the last ingestion attempt for one meeting. */
export interface StoredMeetingIngestionRpc {
    readonly state: "idle" | "running" | "succeeded" | "failed";
    readonly transcript_version: number | null;
    readonly error_code: string | null;
    readonly started_at_ms: number | null;
    readonly finished_at_ms: number | null;
}
export interface StoredMeetingsRpcPayload {
    readonly limit?: number;
}
export interface StoredMeetingsRpcValue {
    readonly items: readonly StoredMeetingRpcEntry[];
}
export interface StoredMeetingTranscriptRpcPayload {
    readonly meeting_id: string;
}
export interface StoredMeetingTranscriptRpcValue {
    readonly meeting_id: string;
    readonly title: string;
    readonly transcript_version: number;
    readonly duration_ms: number | null;
    readonly started_at: string | null;
    readonly audio: StoredMeetingAudioRpc;
    readonly ingestion: StoredMeetingIngestionRpc;
    readonly segments: readonly RecordingRpcSegment[];
}
/** Open or delete one meeting's managed audio; deletion is irreversible. */
export interface StoredMeetingAudioRpcPayload {
    readonly meeting_id: string;
    /** Required by meetings/audio/delete; ignored by meetings/audio/reveal. */
    readonly confirm?: boolean;
}
/** Delete the whole meeting: its rows, its transcript and its audio file. */
export interface StoredMeetingDeleteRpcPayload {
    readonly meeting_id: string;
    /** Ignored by this endpoint; deletion always requires the explicit button. */
    readonly confirm?: boolean;
}
export interface StoredMeetingDeleteRpcValue {
    readonly meeting_id: string;
    readonly freed_bytes: number;
}
export interface StoredMeetingAudioDeletedRpcValue {
    readonly meeting_id: string;
    readonly freed_bytes: number;
}
/** One reconciliation pass over the Open knowledge base folder. */
export interface StoredMeetingsSyncRpcPayload {
    /** false (default) only counts; true removes the missing meetings. */
    readonly apply?: boolean;
}
export interface StoredMeetingsSyncRpcValue {
    readonly removed: number;
    readonly kept: number;
}
export interface OkfIngestRpcPayload {
    readonly meeting_id: string;
    readonly force?: boolean;
}
/** One ingestion attempt, from the queue to its terminal state. */
export interface OkfIngestRpcValue {
    readonly job_id: string | null;
    readonly state: "idle" | "running" | "succeeded" | "failed";
    readonly transcript_version: number | null;
    readonly error_code: string | null;
    readonly message: string | null;
    /** When the running attempt started, for the panel's elapsed clock. */
    readonly started_at_ms: number | null;
}
/**
 * The outcome of one native "choose audio file" dialog. `cancelled` carries no
 * meeting, because nothing was imported; `imported` carries the ids the panel
 * follows the new transcription run with.
 */
export interface RecordingImportRpcResult {
    readonly outcome: "imported" | "cancelled";
    readonly meetingId: string | null;
    readonly jobId: string | null;
    readonly status: "processing" | null;
}
/**
 * Host → client invalidation envelope. Events never carry rows: the client
 * refetches what it shows when one arrives.
 */
export type RecordingEventRpc = {
    readonly kind: "meetings/changed";
    readonly reason: "created" | "transcribed" | "deleted" | "audio-deleted" | "ingested";
    readonly meeting_id: string;
} | {
    readonly kind: "recording/changed";
    readonly meeting_id: string | null;
} | {
    readonly kind: "resync";
};
export type RecordingRpcValue = RecordingPermissions | null | ModelDownloadStatus | ModelSettingsStatus | AppleSpeechLocaleStatus | AppleSpeechInstallResult | RecordingRpcStateValue | RecordingRpcView | TranscriptExportRpcValue | SpeakerNamesRpcValue | AudioDeviceInventoryRpc | string | readonly MeetingReferenceRpcCandidate[] | MeetingReferenceRpcCandidate | StoredMeetingsRpcValue | StoredMeetingTranscriptRpcValue | StoredMeetingsSyncRpcValue | OkfIngestRpcValue | StoredMeetingAudioDeletedRpcValue | StoredMeetingDeleteRpcValue | RecordingImportRpcResult;
export type RecordingRpcResult<T = RecordingRpcValue> = {
    readonly ok: true;
    readonly value: T;
} | {
    readonly ok: false;
    readonly error: {
        readonly code: "internal";
        readonly message: string;
        readonly details: {};
    };
};
