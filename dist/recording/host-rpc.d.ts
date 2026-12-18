import type { ModelDownloadControl } from "../assets/model-download-contract.js";
import type { ModelSettingsStatus } from "../assets/model-settings-contract.js";
import type { AppleSpeechInstallResult, AppleSpeechLocaleStatus } from "../apple-speech/locale-contract.js";
import type { RecordingPermissionControl } from "./permission-contract.js";
import type { TranscriptExportControl } from "../transcripts/transcript-export-contract.js";
import type { AudioDeviceService } from "./audio-devices.js";
import type { MeetingApplication } from "../application/meeting-application.js";
import type { StoredMeetingPanelPort } from "../application/stored-meeting-panel.js";
import { type OkfIngestRpcValue, type RecordingRpcResult, type StoredMeetingDeleteRpcValue, type StoredMeetingRpcEntry, type StoredMeetingTranscriptRpcValue, type StoredMeetingsSyncRpcValue } from "./rpc-contract.js";
type RecordingRpcHandler = (endpoint: string, payload: unknown, signal: AbortSignal) => Promise<RecordingRpcResult>;
export interface RecordingRpcConnection {
    readonly rpc: {
        handle(channel: string, handler: RecordingRpcHandler, options: {
            readonly authority: "loopback";
        }): () => Promise<void>;
    };
}
/**
 * Per-meeting speaker attribution storage. Declared structurally so the RPC layer
 * does not depend on the SQLite implementation.
 */
export interface SpeakerNameStore {
    list(meetingId: string): readonly {
        readonly label: string;
        readonly name: string;
    }[];
    replace(meetingId: string, names: readonly {
        readonly label: string;
        readonly name: string;
    }[]): void;
}
/**
 * One stored meeting as the panel shows it in its list. Declared structurally
 * so the RPC layer does not depend on the storage implementation; the port
 * decides what counts as removable audio and what the browser may know.
 */
export interface StoredMeetingsPort {
    list(limit: number, signal: AbortSignal): Promise<readonly StoredMeetingRpcEntry[]>;
    transcript(meetingId: string, signal: AbortSignal): Promise<StoredMeetingTranscriptRpcValue>;
    /** Count what a reconciliation pass would drop; with `apply`, drop it. */
    sync(apply: boolean, signal: AbortSignal): Promise<StoredMeetingsSyncRpcValue>;
}
export interface StoredMeetingAudioPort {
    /** Ask the desktop shell to open the meeting's audio; null means no shell. */
    reveal(meetingId: string, signal: AbortSignal): Promise<boolean>;
    /** Delete the managed audio; irreversible and the caller confirms first. */
    delete(meetingId: string, signal: AbortSignal): Promise<{
        readonly freedBytes: number;
    }>;
}
export interface OkfIngestionPort {
    /** Latest attempt for a meeting, or idle when it was never ingested. */
    status(meetingId: string, signal: AbortSignal): Promise<OkfIngestRpcValue>;
    /** Force skips the "already ingested" shortcut. */
    ingest(meetingId: string, force: boolean, signal: AbortSignal): Promise<OkfIngestRpcValue>;
}
/** The stored-meeting panel and its bundle sync, kept out of the positional list. */
export interface StoredMeetingRpcPorts {
    readonly panel: StoredMeetingPanelPort;
    /** Remove one meeting with its transcript and audio; the OKF bundle stays. */
    readonly remove: {
        remove(input: {
            readonly meeting_id: string;
        }, signal?: AbortSignal): Promise<StoredMeetingDeleteRpcValue>;
    };
    readonly sync: {
        sync(input: {
            readonly apply?: boolean;
        }, signal?: AbortSignal): Promise<StoredMeetingsSyncRpcValue>;
    };
}
export declare function registerRecordingHostRpc(connection: RecordingRpcConnection, application: MeetingApplication, modelStatus?: (signal: AbortSignal) => Promise<ModelSettingsStatus>, downloads?: ModelDownloadControl, permissions?: RecordingPermissionControl, prepareModels?: (signal: AbortSignal) => Promise<void>, transcripts?: TranscriptExportControl, devices?: AudioDeviceService, chooseOkfDirectory?: (signal?: AbortSignal) => Promise<string | null>, speakerNames?: SpeakerNameStore, stored?: StoredMeetingRpcPorts, chooseAudioFile?: (signal?: AbortSignal) => Promise<string | null>, appleLocales?: {
    status(signal: AbortSignal): Promise<AppleSpeechLocaleStatus>;
    install(locale: string, options: {
        signal: AbortSignal;
    }): Promise<AppleSpeechInstallResult>;
}): () => Promise<void>;
export {};
