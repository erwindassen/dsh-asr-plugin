import type { RecordingRpcView } from "../recording/rpc-contract.js";
import type { PanelViewProps } from "./RecordingPanelView.js";
import type { MeetingReferenceLocaleKey } from "./meeting-reference-locales.js";
import { recordingIcons } from "./recording-icon-assets.js";
export declare function RecordingIcon({ name }: {
    readonly name: keyof typeof recordingIcons;
}): import("react/jsx-runtime").JSX.Element;
/** True while a live meeting is being captured, paused or not. */
export declare function isCapturing(view: RecordingRpcView | null): boolean;
/**
 * Why importing is unavailable right now, or null when it is allowed. A
 * disabled button is skipped by the mouse and the keyboard, so the reason has
 * to travel in the tooltip, and the click handler repeats the same test rather
 * than relying on the attribute alone.
 */
export declare function importBlockedReason(view: RecordingRpcView | null, pending: boolean): MeetingReferenceLocaleKey | null;
export declare function opensBelow(anchorTop: number, clearance?: number): boolean;
/**
 * The transport row: import, start or stop, pause or resume, the two tracks,
 * and the reference.
 */
export declare function RecordingControls(props: PanelViewProps): import("react/jsx-runtime").JSX.Element;
