import { type AppleSpeechInstallErrorCode, type AppleSpeechInstallProgress, type AppleSpeechInstallResult, type AppleSpeechLocaleStatus } from "./locale-contract.js";
import { type AppleSpeechRuntimeProbe, type AppleSpeechSubprocess } from "./runtime-descriptor.js";
export type AppleSpeechLocaleServiceOptions = {
    readonly subprocess: AppleSpeechSubprocess;
    readonly packageRoot: string;
    readonly probe: AppleSpeechRuntimeProbe;
    readonly descriptorPath?: string;
    /** Timeout for one locale installation; discovery uses the probe timeout. */
    readonly timeoutMs?: number;
    readonly progressPollMs?: number;
};
export type AppleSpeechLocaleInstallOptions = {
    readonly signal?: AbortSignal;
    readonly onProgress?: (progress: AppleSpeechInstallProgress) => void;
};
/** A locale discovery or installation failure with a stable, localizable code. */
export declare class AppleSpeechLocaleError extends Error {
    readonly code: AppleSpeechInstallErrorCode;
    constructor(code: AppleSpeechInstallErrorCode, message?: string, options?: {
        cause?: unknown;
    });
}
/**
 * Host-side Apple Speech locale discovery and on-demand installation. Only one
 * installation runs at a time; the current progress is visible through
 * `status()` while the installation is pending.
 */
export declare class AppleSpeechLocaleService {
    private readonly options;
    private active;
    private installing;
    constructor(options: AppleSpeechLocaleServiceOptions);
    status(signal?: AbortSignal): Promise<AppleSpeechLocaleStatus>;
    install(locale: string, options?: AppleSpeechLocaleInstallOptions): Promise<AppleSpeechInstallResult>;
}
