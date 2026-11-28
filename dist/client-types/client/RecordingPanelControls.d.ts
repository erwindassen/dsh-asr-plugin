import type { RecordingRpcView } from "../recording/rpc-contract.js";
import type { PanelViewProps } from "./RecordingPanelView.js";
import { recordingIcons } from "./recording-icon-assets.js";
export declare function RecordingIcon({ name }: {
    readonly name: keyof typeof recordingIcons;
}): import("react/jsx-runtime").JSX.Element;
/** True while a live meeting is being captured, paused or not. */
export declare function isCapturing(view: RecordingRpcView | null): boolean;
export declare function opensBelow(anchorTop: number, clearance?: number): boolean;
/** The transport row: start or stop, pause or resume, the two tracks, and the reference. */
export declare function RecordingControls(props: PanelViewProps): import("react/jsx-runtime").JSX.Element;
