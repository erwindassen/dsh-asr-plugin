import type { StoredMeetingTranscriptRpcValue, StoredMeetingsRpcValue, OkfIngestRpcValue } from "../recording/rpc-contract.js";
import type { DatabaseSync } from "node:sqlite";
import type { StoredMeetingAudioState } from "./meeting-application.js";
import type { MeetingRecord } from "../storage/types.js";
/**
 * What the stored-meeting panel needs from the rest of the host. `host-rpc.ts`
 * declares no port of its own yet, so this interface is written against the
 * frozen RPC types in `rpc-contract.ts`: the panel produces exactly the shapes
 * the RPC layer forwards, and the RPC layer stays a transport.
 */
export interface StoredMeetingPanelPort {
    /** `meetings/list`; one entry per stored meeting, newest first. */
    listMeetings(input: {
        readonly limit?: number;
    }, signal?: AbortSignal): Promise<StoredMeetingsRpcValue>;
    /** `meetings/transcript`; the committed transcript of one meeting. */
    meetingTranscript(input: {
        readonly meetingId: string;
    }, signal?: AbortSignal): Promise<StoredMeetingTranscriptRpcValue>;
    /** `okf/ingest`; starts one ingestion and answers with the attempt's state. */
    ingest(meetingId: string, force: boolean, signal?: AbortSignal): Promise<OkfIngestRpcValue>;
    /** `okf/ingest/status`; the state of the last attempt for one meeting. */
    ingestionStatus(meetingId: string, signal?: AbortSignal): Promise<OkfIngestRpcValue>;
}
/**
 * The ingestion side of the panel. The orchestration lives in `src/okf/`, so
 * the panel takes it as a port and never imports the ingestion service itself.
 */
export interface StoredMeetingIngestionPort {
    start(meetingId: string, options: {
        readonly force: boolean;
    }): Promise<OkfIngestRpcValue>;
    status(meetingId: string): OkfIngestRpcValue;
}
export interface StoredMeetingPanelOptions {
    /** Live connection to the meeting database; the panel never opens its own. */
    readonly database: () => DatabaseSync;
    /**
     * Audio facts for one meeting. Implemented by the meeting application on top
     * of the managed audio store, so a size is measured, never remembered.
     */
    readonly audio: (meetingId: string, options: {
        readonly active: boolean;
    }) => Promise<StoredMeetingAudioState>;
    /**
     * Live transcription or capture for this row. The stored status can lag a run
     * that has not committed yet, so the panel asks the application.
     */
    readonly activeJobIdFor?: (meeting: MeetingRecord) => string | null;
    /** Ingestion, when the knowledge base is configured on this host. */
    readonly ingestion?: StoredMeetingIngestionPort;
}
export declare function createStoredMeetingPanel(options: StoredMeetingPanelOptions): StoredMeetingPanelPort;
/** Re-exported so the RPC layer can bound `meetings/list` without importing storage. */
export declare const STORED_MEETING_DEFAULT_LIMIT = 20;
