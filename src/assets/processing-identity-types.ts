export type ProcessingMode = "base" | "enhanced";

/**
 * Recognizer family that produced a transcript. Identity is engine-aware so
 * cached results and Worker launches never mix families.
 */
export type AsrEngine = "paraformer" | "parakeet" | "apple";

export const ASR_ENGINES: readonly AsrEngine[] = Object.freeze(["paraformer", "parakeet", "apple"]);

/**
 * Runtime facts that feed the Apple Speech processing identity. They come from
 * a verified runtime descriptor probe, never from user settings.
 */
export interface AppleProcessingRuntime {
  readonly osVersion: string;
  readonly osBuild: string;
  readonly addonSha256: string;
}

export interface ProcessingIdentity {
  readonly mode: ProcessingMode;
  readonly engine: AsrEngine;
  readonly baseModelFingerprint: string;
  readonly punctuationModelFingerprint: string | null;
  readonly compatibilityFingerprint: string;
  readonly engineFingerprint: string;
}
