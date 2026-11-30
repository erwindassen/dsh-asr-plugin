import type { StateDotState } from "@deepseek-ai/dsh-client-ui-primitives";
import type { AudioDeviceInventoryRpc, RecordingRpcControlPayload, RecordingRpcSegment, RecordingRpcView } from "../recording/rpc-contract.js";
import type { RecordingPendingAction, SpeakerAttribution, Translate } from "./RecordingPanel.js";
import type { StoredMeetings } from "./use-stored-meetings.js";
import type { UiAppearance } from "./appearance.js";
import type { StoredMeetingRpcEntry } from "../recording/rpc-contract.js";
import type { ConfigForm } from "@deepseek-ai/dsh-client-ui-settings/client";
export interface PanelViewProps {
    readonly attribution?: SpeakerAttribution | undefined;
    /** Typeface and text size chosen in the plugin settings. */
    readonly appearance?: UiAppearance | undefined;
    readonly exportNotice?: string | null;
    readonly exportTranscript?: () => Promise<void>;
    /** Opens the file picker; a dismissed picker resolves without a notice. */
    readonly importAudio?: () => Promise<void>;
    /** True only while an import call is in flight, so it can show progress. */
    readonly importPending?: boolean;
    readonly prepare?: (signal: AbortSignal) => Promise<void>;
    readonly hasRecordingHistory: boolean;
    readonly failure: string | null;
    readonly join: () => Promise<void>;
    readonly pending: boolean;
    readonly pendingAction: RecordingPendingAction;
    readonly preview: readonly RecordingRpcSegment[];
    readonly devices: AudioDeviceInventoryRpc | null;
    readonly refreshDevices: () => Promise<void>;
    readonly run: (payload: RecordingRpcControlPayload) => Promise<void>;
    readonly selectDevice: (track: "mic" | "system", uid: string) => Promise<void>;
    readonly selectedDevices: {
        readonly mic: string;
        readonly system: string;
    };
    readonly settings?: ConfigForm<Record<string, unknown>> | undefined;
    readonly settingsRevision?: number | undefined;
    readonly translate: Translate;
    readonly view: RecordingRpcView | null;
    /** The stored meetings, their transcripts and their audio. */
    readonly stored?: StoredMeetings | undefined;
    /** The delete-audio confirmation, owned by the container. */
    readonly audioActions?: AudioActions | undefined;
}
/**
 * The state a stored meeting is in right now, as the list chip shows it. The
 * live facts win over the stored ones: a meeting that is being recorded or
 * transcribed is not "not processed".
 */
export declare function meetingState(entry: StoredMeetingRpcEntry): {
    readonly key: "panel.state.recording" | "panel.state.transcribing" | "panel.state.ingested" | "panel.state.failed" | "panel.state.idle";
    readonly tone: StateDotState;
};
/** What the transcript header offers, and the labels each action carries now. */
export interface AudioActions {
    readonly confirmingDelete: boolean;
    readonly deleteLabel: string;
    readonly requestDelete: () => void;
}
export declare function RecordingPanelView(props: PanelViewProps): import("react/jsx-runtime").JSX.Element;
