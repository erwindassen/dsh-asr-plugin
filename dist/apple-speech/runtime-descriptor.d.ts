import type { SubprocessHandle, SubprocessSpawnSpec } from "@deepseek-ai/dsh-subprocess";
/**
 * Minimal subprocess port so probes and the locale service can be exercised
 * without a real host. The plugin injects the DSH `subprocess` service.
 */
export interface AppleSpeechSubprocess {
    spawn(spec: SubprocessSpawnSpec): SubprocessHandle;
}
export type AppleSpeechUnavailableReason = "ADDON_HASH_MISMATCH" | "ADDON_MISSING" | "ADDON_SIZE_MISMATCH" | "ADDON_UNPINNED" | "DESCRIPTOR_INVALID" | "DESCRIPTOR_MISSING" | "LOCALE_CLI_ABORTED" | "LOCALE_CLI_FAILED" | "LOCALE_CLI_HASH_MISMATCH" | "LOCALE_CLI_INVALID_OUTPUT" | "LOCALE_CLI_MISSING" | "LOCALE_CLI_SIZE_MISMATCH" | "LOCALE_CLI_TIMEOUT" | "LOCALE_CLI_UNPINNED" | "OS_UNSUPPORTED" | "PROBE_ABORTED" | "PROBE_FAILED";
export type AppleSpeechRuntimeErrorCode = AppleSpeechUnavailableReason | "LOCALE_CLI_ABORTED";
export declare class AppleSpeechRuntimeError extends Error {
    readonly code: AppleSpeechRuntimeErrorCode;
    constructor(code: AppleSpeechRuntimeErrorCode, message?: string, options?: ErrorOptions);
}
/** Either artifact pinned by the runtime descriptor. */
export interface AppleSpeechArtifactInventory {
    readonly path: string;
    readonly sha256: string;
    readonly bytes: number;
}
/**
 * Contents of `dist/assets/apple-speech.json`. Built native artifacts are
 * pinned here instead of in the model manifest or supply chain.
 */
export interface AppleSpeechDescriptor {
    readonly schemaVersion: 1;
    readonly apiVersion: number;
    readonly minimumMacOS: string;
    readonly addon: AppleSpeechArtifactInventory;
    readonly localeCli: AppleSpeechArtifactInventory;
}
export interface AppleSpeechProbeResult {
    readonly available: boolean;
    readonly reason?: AppleSpeechUnavailableReason;
    readonly osVersion: string | null;
    readonly osBuild: string | null;
    readonly supported: readonly string[];
    readonly installed: readonly string[];
    readonly addonSha256: string | null;
}
export interface AppleSpeechProbeRequest {
    /** Ignore a cached result and run the probe again. */
    readonly refresh?: boolean;
    readonly signal?: AbortSignal;
}
export interface AppleSpeechProbeSource {
    probe(request?: AppleSpeechProbeRequest): Promise<AppleSpeechProbeResult>;
}
export interface AppleSpeechRuntimeProbe extends AppleSpeechProbeSource {
    /** Drop the cached result; the next probe runs fresh. */
    invalidate(): void;
}
export interface AppleSpeechProbeOptions {
    readonly subprocess: AppleSpeechSubprocess;
    /** Directory containing `dist/assets/apple-speech.json` and the pinned artifacts. */
    readonly packageRoot: string;
    readonly descriptorPath?: string;
    readonly signal?: AbortSignal;
    readonly timeoutMs?: number;
    readonly maxOutputBytes?: number;
}
export interface AppleSpeechRuntimeProbeOptions extends AppleSpeechProbeOptions {
    readonly cacheTtlMs?: number;
}
export interface AppleLocaleCliOptions {
    readonly subprocess: AppleSpeechSubprocess;
    readonly packageRoot: string;
    readonly descriptorPath?: string;
    readonly signal?: AbortSignal;
    readonly timeoutMs?: number;
    readonly maxOutputBytes?: number;
    /**
     * Receives newly captured stdout text while the CLI runs. Throws
     * `LOCALE_CLI_INVALID_OUTPUT` if the collected buffer lost bytes before a
     * consumer could observe the complete JSON-lines stream.
     */
    readonly onStdout?: (chunk: string) => void;
    /** How often captured stdout is handed to `onStdout` while the CLI runs. */
    readonly progressPollMs?: number;
}
export interface AppleLocaleCliResult {
    readonly exitCode: number | null;
    readonly signal: NodeJS.Signals | null;
    readonly stdout: string;
    readonly stderr: string;
    readonly descriptor: AppleSpeechDescriptor;
    readonly localeCliPath: string;
}
export interface AppleLocaleInventory {
    readonly osVersion: string;
    readonly osBuild: string;
    readonly supported: readonly string[];
    readonly installed: readonly string[];
}
export declare function defaultAppleSpeechDescriptorPath(packageRoot: string): string;
/** Validates the additive descriptor; placeholders are classified later by `verifyArtifact`. */
export declare function parseAppleSpeechDescriptor(value: unknown): AppleSpeechDescriptor;
export declare function readAppleSpeechDescriptor(descriptorPath: string): Promise<AppleSpeechDescriptor>;
/**
 * Spawns the pinned locale CLI through DSH's subprocess service. Reads the
 * descriptor and verifies the CLI digest before every invocation. Arguments
 * are passed as an argv array; no shell is involved.
 */
export declare function runAppleLocaleCli(args: readonly string[], options: AppleLocaleCliOptions): Promise<AppleLocaleCliResult>;
/** Parses `dsh-asr-apple-locale locales --json`. Unknown or inconsistent shapes are rejected wholesale. */
export declare function parseAppleLocaleInventory(value: unknown): AppleLocaleInventory;
/** True when `version` is at least `minimum`. Versions are 2-3 numeric components. */
export declare function meetsMinimumMacOS(version: string, minimum: string): boolean;
/**
 * One-shot Apple Speech runtime probe. Never throws for an ordinary
 * missing/unpinned/mismatched/incompatible installation: those are reported
 * as `{available: false, reason}` so settings reads stay total.
 */
export declare function probeAppleSpeechRuntime(options: AppleSpeechProbeOptions): Promise<AppleSpeechProbeResult>;
/**
 * Cached probe for settings reads, selector choices and worker launch. A
 * successful and a failed result are both cached for `cacheTtlMs`; callers
 * that just changed the installation pass `{refresh: true}` or `invalidate()`.
 */
export declare function createAppleSpeechRuntimeProbe(options: AppleSpeechRuntimeProbeOptions): AppleSpeechRuntimeProbe;
