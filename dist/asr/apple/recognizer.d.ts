import type { FunAsrRecognizer } from "../funasr/pipeline.js";
import type { AppleSpeechRun } from "./text.js";
export declare const APPLE_SPEECH_ADDON_FILE = "apple-speech.node";
export interface AppleSpeechTranscript {
    readonly text: string;
    readonly runs: readonly AppleSpeechRun[];
    readonly confidence?: number;
}
export interface AppleTranscribeOptions {
    readonly language?: string;
    readonly timeoutMs?: number;
}
/** The native recognizer surface exported by `apple-speech.node`. */
export interface AppleSpeechRecognizerHandle {
    open(): Promise<void>;
    transcribe(samples: Float32Array, options?: AppleTranscribeOptions): Promise<AppleSpeechTranscript>;
    close(): Promise<void>;
}
export interface AppleSpeechAddon {
    readonly Recognizer: new (locale: string) => AppleSpeechRecognizerHandle;
}
export interface AppleRecognizerConfig {
    readonly addonPath: string;
    readonly locale: string;
    /** BCP-47 transcription hint; the addon rejects values longer than 64 bytes. */
    readonly language?: string;
    readonly timeoutMs?: number;
    /** Test-only pre-resolved addon; production loads `addonPath`. */
    readonly addon?: unknown;
}
/**
 * The pinned addon ships beside the other native addons at
 * `<packagedNativeRoot>/native/<platform>-<arch>/apple-speech.node`.
 */
export declare function appleSpeechAddonPath(packagedNativeRoot: string): string;
/**
 * Loads the native Apple Speech addon, opens one recognizer for `locale` and
 * returns the same `recognize(samples)` contract as the other ASR engines.
 * Each call owns the recognizer until `close()`.
 */
export declare function loadAppleRecognizer(config: AppleRecognizerConfig): Promise<FunAsrRecognizer>;
