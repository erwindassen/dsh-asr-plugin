import type { AsrEngine, ProcessingMode } from "./processing-identity-types.js";
export type ModelGroupState = "ready" | "missing" | "invalid";
export interface ModelGroupStatus {
    readonly state: ModelGroupState;
    readonly issues: readonly {
        readonly id: string;
        readonly code: string;
        readonly action: string;
    }[];
}
/**
 * Apple Speech readiness. Present only when the selected engine is `apple`;
 * older engines keep the exact status shape they had before.
 */
export interface AppleSpeechReadiness {
    readonly available: boolean;
    /** Reason the selection is not ready; null when `selectedReady` is true. */
    readonly reason: string | null;
    readonly locale: string | null;
    readonly localeAllowlisted: boolean;
    readonly localeInstalled: boolean;
    readonly osVersion: string | null;
    readonly osBuild: string | null;
    readonly supported: readonly string[];
    readonly installed: readonly string[];
}
export interface ModelSettingsStatus {
    readonly engine: AsrEngine;
    readonly mode: ProcessingMode;
    readonly preference: boolean | null;
    readonly inheritedLegacy: boolean;
    readonly selectedReady: boolean;
    readonly base: ModelGroupStatus;
    readonly parakeet: ModelGroupStatus;
    readonly punctuation: ModelGroupStatus;
    readonly native: ModelGroupStatus;
    readonly dataDirectory: string;
    /** Additive: Apple Speech runtime readiness for the selected locale. */
    readonly apple?: AppleSpeechReadiness;
}
