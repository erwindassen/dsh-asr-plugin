import type { RecordingRpcClient } from "./recording-rpc-client.js";
import type { OkfIngestRpcValue, StoredMeetingRpcEntry, StoredMeetingTranscriptRpcValue } from "../recording/rpc-contract.js";
import type { Translate } from "./RecordingPanel.js";
/** How many meetings the panel asks for; the host clamps to its own maximum. */
export declare const STORED_MEETINGS_LIMIT = 50;
/**
 * The fallback poll interval. Events are the primary source; this only runs
 * while the event channel is reconnecting, and it is a plain re-read rather
 * than an inferred change.
 */
export declare const STORED_MEETINGS_POLL_MS = 4000;
export type IngestionFailure = "notConfigured" | "noTranscript" | "busy" | "noModel" | "unavailable";
export interface MeetingIngestion {
    readonly running: boolean;
    readonly outcome: OkfIngestRpcValue | null;
    readonly failure: IngestionFailure | null;
    /** The host's own words for the last failure, shown under the alert. */
    readonly detail: string | null;
    readonly start: () => Promise<void>;
}
export interface StoredMeetings {
    readonly entries: readonly StoredMeetingRpcEntry[];
    readonly loading: boolean;
    readonly error: boolean;
    readonly selected: StoredMeetingRpcEntry | null;
    readonly transcript: StoredMeetingTranscriptRpcValue | null;
    readonly transcriptLoading: boolean;
    readonly transcriptError: string | null;
    readonly audioFailure: "delete" | "reveal" | null;
    readonly freedBytes: number | null;
    readonly select: (meetingId: string) => void;
    readonly clear: () => void;
    readonly reload: () => void;
    readonly openAudio: () => Promise<void>;
    readonly deleteAudio: () => Promise<void>;
    /** Delete one meeting entirely; the bundle keeps whatever it already holds. */
    readonly deleteMeeting: (meetingId: string) => Promise<void>;
    readonly meetingFailure: string | null;
    readonly clearedFailure: () => void;
    readonly ingestion: MeetingIngestion;
}
/**
 * Read the failure family out of a host code. The code may arrive wrapped in
 * an RPC error message, so the check is containment, not equality.
 */
export declare function ingestionFailure(cause: unknown): IngestionFailure;
/**
 * One ingestion's lifecycle as the panel needs it: started by the user, kept
 * alive by the host, reported by events, with the status endpoint as the
 * recovery path after a missed event or a reload.
 */
export declare function useMeetingIngestion(options: {
    readonly client: RecordingRpcClient;
    readonly meetingId: string | null;
    readonly mounted: React.RefObject<boolean>;
    readonly onSettled: () => void;
}): MeetingIngestion;
/**
 * The meeting list and the selected transcript.
 *
 * Invalidation events decide when to re-read; the list never guesses. The
 * fallback poll only runs while the event channel is reconnecting, and a
 * recording that ends triggers one more read so a new meeting appears.
 */
export declare function useStoredMeetings(options: {
    readonly client: RecordingRpcClient;
    readonly mounted: React.RefObject<boolean>;
    readonly active: boolean;
    readonly recordingPhase: string | null;
    readonly translate: Translate;
}): StoredMeetings;
/** Format freed bytes for the confirmation line. */
export declare function freedLabel(bytes: number, translate: Translate): string;
