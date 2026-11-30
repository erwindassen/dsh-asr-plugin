import type { SubprocessHandle, SubprocessSpawnSpec } from "@deepseek-ai/dsh-subprocess";
/** Native open dialog used for audio import: one existing audio file. */
export interface FilePickerRequest {
    /** Canonical `/` for an absent directory: an omitted argv item is not the same as `/`. */
    readonly defaultDirectory: string;
    readonly signal?: AbortSignal;
}
/** Resolves the absolute file the user picked, or null when the dialog was cancelled. */
export interface FilePicker {
    chooseFile(request: FilePickerRequest): Promise<string | null>;
}
export interface FilePickerSubprocess {
    spawn(spec: SubprocessSpawnSpec): SubprocessHandle;
}
/**
 * AppleScript for the standard macOS open dialog. `choose file` is the sibling
 * of the folder chooser and, unlike `tell application "System Events"`, needs
 * no extra automation permission.
 *
 * The whole script is ONE `-e` body around an `on run argv` handler: osascript
 * reads `-e` lines after a `--` separator as script text, and it refuses a
 * script whose top-level run handler coexists with other top-level code, so
 * the dialog directory travels as the first argv item instead. Cancelling is
 * mapped to the bare `-128` that the caller classifies, and a missing pick
 * becomes `-1728` rather than an empty path.
 */
export declare function buildFilePickerScript(prompt?: string): string;
export interface FilePickerFailure {
    readonly cancelled: boolean;
    readonly reason: string;
}
/** Same split as the folder chooser: `(-128)` is the user, anything else is a failure. */
export declare function classifyFilePickerFailure(stderr: string): FilePickerFailure;
export interface MacFilePickerOptions {
    readonly subprocess: FilePickerSubprocess;
    readonly timeoutMs?: number;
}
/** Cancelling resolves null; it never surfaces as a `PickerError`. */
export declare function createMacFilePicker(options: MacFilePickerOptions): (request: FilePickerRequest) => Promise<string | null>;
