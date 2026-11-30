import type { ClientConnectionRpc } from "@deepseek-ai/dsh-client-connection/client";
import type { ConfigForm } from "@deepseek-ai/dsh-client-ui-settings/client";
import type { RecordingRpcControlPayload, RecordingRpcSegment, RecordingRpcView } from "../recording/rpc-contract.js";
import type { MeetingReferenceLocaleKey } from "./meeting-reference-locales.js";
import { type SpeakerNameMap } from "../transcripts/speaker-attribution.js";
import { RecordingRpcClient } from "./recording-rpc-client.js";
export type RecordingPendingAction = RecordingRpcControlPayload["action"] | "export" | "join" | null;
export type Translate = (key: MeetingReferenceLocaleKey, params?: Readonly<Record<string, string>>) => string;
export interface RecordingReferenceActions {
    join(view: RecordingRpcView | null): Promise<void>;
    observeRecording(view: RecordingRpcView | null): void;
    recordingStarted(view: RecordingRpcView, sessionId?: string): Promise<void>;
}
interface LocaleFace {
    getSnapshot(): {
        readonly revision: number;
    };
    subscribe(listener: () => void): () => void;
}
interface RecordingPanelProps {
    readonly currentSessionId: () => string | undefined;
    readonly locale: LocaleFace;
    readonly references: RecordingReferenceActions;
    readonly rpc: ClientConnectionRpc;
    readonly settings?: ConfigForm<Record<string, unknown>>;
    readonly translate: Translate;
    /**
     * Receives the panel's latest snapshot. The host uses it to open DSH's right
     * column when a recording starts; it never changes what the panel renders.
     */
    readonly onSnapshot?: (view: RecordingRpcView | null) => void;
}
export interface SpeakerAttributionFailure {
    readonly action: "load" | "save";
    readonly code: string;
}
export interface SpeakerAttribution {
    readonly labels: readonly string[];
    readonly names: SpeakerNameMap;
    readonly saving: boolean;
    readonly failure: SpeakerAttributionFailure | null;
    readonly update: (label: string, name: string) => void;
}
interface ImportAudioOptions {
    readonly client: RecordingRpcClient;
    readonly mounted: React.RefObject<boolean>;
    /** The stored-meetings controller; a committed import must appear at once. */
    readonly reloadMeetings: () => void;
    readonly setError: (value: string | null) => void;
    readonly setImportPending: (value: boolean) => void;
}
/**
 * Imports one audio file through the shell's picker. The list is reloaded here
 * rather than left to the `meetings/changed` event, so the new meeting is on
 * screen as soon as the call returns. A dismissed picker is not an error, so it
 * leaves the panel exactly as it was.
 */
export declare function useAudioImport(options: ImportAudioOptions): () => Promise<void>;
interface SpeakerAttributionOptions {
    readonly client: RecordingRpcClient;
    readonly labels: readonly string[];
    readonly meetingId: string | null;
    readonly mounted: React.RefObject<boolean>;
}
/** Distinct speaker labels of the visible draft, in first-appearance order. */
export declare function speakerLabels(preview: readonly RecordingRpcSegment[]): readonly string[];
/**
 * Keeps the names typed for the current draft in sync with the stored
 * attribution: loads on a new meeting or new labels and saves edits after a
 * short pause, so typing does not produce one request per keystroke.
 */
export declare function useSpeakerAttribution(options: SpeakerAttributionOptions): SpeakerAttribution;
interface TranscriptExportOptions {
    readonly client: RecordingRpcClient;
    readonly labels: readonly string[];
    readonly mounted: React.RefObject<boolean>;
    readonly setError: (value: string | null) => void;
    readonly setNotice: (value: string | null) => void;
    readonly setPending: (value: RecordingPendingAction) => void;
    readonly settings: ConfigForm<Record<string, unknown>> | undefined;
    readonly speakerNames: SpeakerNameMap;
    /** The meeting whose transcript is on screen: the stored one, else the live one. */
    readonly meetingId: string | null;
    readonly translate: Translate;
}
/**
 * Exports the committed Markdown transcript. The configured folder is used by
 * default; modifier-click asks for a folder and remembers it, so the first
 * export also configures the plugin setting. Renamed speakers are sent along,
 * and an untouched map leaves the payload exactly as before.
 */
export declare function useTranscriptExport(options: TranscriptExportOptions): () => Promise<void>;
export declare function RecordingPanel(props: RecordingPanelProps): import("react/jsx-runtime").JSX.Element;
export {};
