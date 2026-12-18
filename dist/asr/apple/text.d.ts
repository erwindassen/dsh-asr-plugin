import type { FunAsrChunkDraft } from "../funasr/pipeline.js";
/** Apple Speech is self-punctuating; a chunk never exceeds this token count. */
export declare const APPLE_MAX_TOKENS = 20000;
export interface AppleSpeechRun {
    readonly text: string;
    readonly startMs: number;
    readonly endMs: number;
}
export interface AppleSpeechTranscriptLike {
    readonly runs: readonly AppleSpeechRun[];
}
export interface AppleChunkText {
    readonly puncInput: string;
    readonly punctuation: {
        readonly ids: readonly number[];
        readonly list: readonly string[];
    };
    readonly rawText: string;
    readonly timestampsMs: readonly (readonly [number, number])[];
    readonly tokenCount: number;
    readonly tokens: readonly string[];
}
export interface AppleChunkDraftOptions {
    readonly durationMs: number;
    readonly featureFrames: number;
    readonly inferenceMs: number;
}
/**
 * Shapes the native `runs` into the word-level fields of a FunASR chunk draft.
 * Timestamps are contiguous, non-overlapping and inside `durationMs`; a chunk
 * whose invariants cannot be satisfied is rejected with `FunAsrError`.
 */
export declare function appleChunkText(result: AppleSpeechTranscriptLike, durationMs: number): AppleChunkText;
/**
 * Builds the complete `FunAsrChunkDraft` the pipeline validates. `durationMs`
 * and `featureFrames` come from the chunk that was handed to the addon.
 */
export declare function appleChunkDraft(result: AppleSpeechTranscriptLike, options: AppleChunkDraftOptions): FunAsrChunkDraft;
