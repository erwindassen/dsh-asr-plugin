import { type RecordingEventSource, type RecordingEventSubscription } from "./recording-events.js";
import type { ClientConnectionRpc } from "@deepseek-ai/dsh-client-connection/client";
import { type AudioDeviceInventoryRpc, type MeetingReferenceRpcCandidate, type MeetingReferenceRpcCandidatesPayload, type MeetingReferenceRpcResolvePayload, type OkfIngestRpcPayload, type OkfIngestRpcValue, type RecordingEventRpc, type RecordingImportRpcResult, type RecordingRpcControlPayload, type RecordingRpcStateValue, type RecordingRpcView, type SaveSpeakerNamesRpcPayload, type SpeakerNamesRpcPayload, type SpeakerNamesRpcValue, type StoredMeetingAudioRpcPayload, type StoredMeetingDeleteRpcValue, type StoredMeetingAudioDeletedRpcValue, type StoredMeetingTranscriptRpcPayload, type StoredMeetingTranscriptRpcValue, type StoredMeetingsRpcPayload, type StoredMeetingsRpcValue, type StoredMeetingsSyncRpcPayload, type StoredMeetingsSyncRpcValue, type TranscriptExportRpcPayload, type TranscriptExportRpcValue } from "../recording/rpc-contract.js";
export declare function parseRecordingRpcView(value: unknown): RecordingRpcView;
export declare class RecordingRpcClient {
    private readonly rpc;
    private readonly events?;
    /**
     * @param rpc - the unary channel.
     * @param events - the live channel; without it every subscription polls.
     */
    constructor(rpc: ClientConnectionRpc, events?: RecordingEventSource | undefined);
    prepareModels(signal?: AbortSignal): Promise<void>;
    state(signal?: AbortSignal): Promise<RecordingRpcStateValue>;
    referenceCandidates(payload: MeetingReferenceRpcCandidatesPayload, signal?: AbortSignal): Promise<readonly MeetingReferenceRpcCandidate[]>;
    resolveMeetingReference(payload: MeetingReferenceRpcResolvePayload, signal?: AbortSignal): Promise<MeetingReferenceRpcCandidate>;
    control(payload: RecordingRpcControlPayload, signal?: AbortSignal): Promise<RecordingRpcView>;
    exportTranscript(payload: TranscriptExportRpcPayload, signal?: AbortSignal): Promise<TranscriptExportRpcValue>;
    /**
     * Opens the shell's file picker and queues the chosen audio for
     * transcription. A dismissed picker is an outcome, not a failure, so the
     * caller can stay silent about it.
     */
    importAudio(signal?: AbortSignal): Promise<RecordingImportRpcResult>;
    /** Speaker label to display name for one meeting; unnamed labels are absent. */
    speakerNames(payload: SpeakerNamesRpcPayload, signal?: AbortSignal): Promise<SpeakerNamesRpcValue>;
    /** Replaces the stored attribution for one meeting; an empty map clears it. */
    saveSpeakerNames(payload: SaveSpeakerNamesRpcPayload, signal?: AbortSignal): Promise<SpeakerNamesRpcValue>;
    /** Lists CoreAudio devices through the signed helper. */
    listDevices(signal?: AbortSignal): Promise<AudioDeviceInventoryRpc>;
    /** Resolves the folder the user picked, or null when the dialog was cancelled. */
    chooseTranscriptDirectory(signal?: AbortSignal): Promise<string | null>;
    /** Resolves the Open knowledge base folder the user picked, or null when cancelled. */
    chooseOkfDirectory(signal?: AbortSignal): Promise<string | null>;
    /** Stored meetings, newest first, as the panel list shows them. */
    listMeetings(payload?: StoredMeetingsRpcPayload, signal?: AbortSignal): Promise<StoredMeetingsRpcValue>;
    /** One meeting's committed transcript with its audio and ingestion facts. */
    meetingTranscript(payload: StoredMeetingTranscriptRpcPayload, signal?: AbortSignal): Promise<StoredMeetingTranscriptRpcValue>;
    /**
     * Asks the shell to reveal one meeting's audio. Resolves true when it was
     * revealed; false means the panel should offer its own open action instead.
     */
    revealMeetingAudio(payload: StoredMeetingAudioRpcPayload, signal?: AbortSignal): Promise<boolean>;
    /** Deletes one meeting's managed audio. Irreversible, so `confirm` is required. */
    /**
     * Delete a whole meeting: rows, transcript and audio file. The knowledge base
     * bundle is a separate derivative and is never touched by this.
     */
    deleteMeeting(payload: {
        readonly meeting_id: string;
    }, signal?: AbortSignal): Promise<StoredMeetingDeleteRpcValue>;
    deleteMeetingAudio(payload: StoredMeetingAudioRpcPayload, signal?: AbortSignal): Promise<StoredMeetingAudioDeletedRpcValue>;
    /** Counts, or with `apply` drops, meetings whose knowledge-base file vanished. */
    syncMeetings(payload?: StoredMeetingsSyncRpcPayload, signal?: AbortSignal): Promise<StoredMeetingsSyncRpcValue>;
    /** Starts one ingestion; the returned state is already the queued attempt. */
    ingestMeeting(payload: OkfIngestRpcPayload, signal?: AbortSignal): Promise<OkfIngestRpcValue>;
    /**
     * The recovery path for ingestion status: the event channel reports change,
     * this reports the state after a missed event or a reload.
     */
    ingestionStatus(meetingId: string, signal?: AbortSignal): Promise<OkfIngestRpcValue>;
    /**
     * Subscribes to invalidation events.
     *
     * Events push on the Connection's own socket; while that channel is missing,
     * closing, or reconnecting the subscription polls `onPoll` instead, so the
     * panel keeps up on every DSH series. A malformed event ends the channel
     * rather than reaching the listener. Unsubscribing is idempotent.
     */
    subscribeEvents(listener: (event: RecordingEventRpc) => void, onPoll: () => void, events?: RecordingEventSource | undefined): RecordingEventSubscription;
}
