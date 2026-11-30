import type { SubprocessHandle, SubprocessSpawnSpec } from "@deepseek-ai/dsh-subprocess";
/** Native save dialog used for the one export action: one Markdown file. */
export interface SaveFilePickerRequest {
    /** File name the dialog proposes, including the extension. */
    readonly defaultName: string;
    /** Folder the dialog opens in; the dialog falls back to its own default when absent. */
    readonly defaultDirectory?: string;
    readonly prompt: string;
    readonly signal?: AbortSignal;
}
/** Resolves the absolute destination file the user picked, or null when cancelled. */
export interface SaveFilePicker {
    chooseDestination(request: SaveFilePickerRequest): Promise<string | null>;
}
export interface SaveFilePickerSubprocess {
    spawn(spec: SubprocessSpawnSpec): SubprocessHandle;
}
/**
 * AppleScript for the standard macOS save dialog. `choose file name` is the
 * sibling of the folder chooser and, unlike `tell application "System Events"`,
 * needs no extra automation permission. The dialog's own extension handling is
 * disabled so the name that reaches the host is exactly the one the user sees.
 */
export declare function buildSaveFilePickerScript(defaultName: string, prompt: string, defaultDirectory?: string): string[];
export interface SaveFilePickerFailure {
    readonly cancelled: boolean;
    readonly reason: string;
}
/** Same split as the folder chooser: `(-128)` is the user, anything else is a failure. */
export declare function classifySaveFilePickerFailure(stderr: string): SaveFilePickerFailure;
export interface MacSaveFilePickerOptions {
    readonly subprocess: SaveFilePickerSubprocess;
    readonly timeoutMs?: number;
}
export declare function createMacSaveFilePicker(options: MacSaveFilePickerOptions): SaveFilePicker;
