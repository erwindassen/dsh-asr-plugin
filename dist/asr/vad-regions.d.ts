export interface SpeechBlock {
    readonly endMs: number;
    readonly speakerTurn: number;
    readonly startMs: number;
}
export interface SpeechRegion {
    readonly endMs: number;
    readonly startMs: number;
}
/**
 * Hard ceiling for one recognizer input. The Parakeet transducer's
 * relative-position encoding cannot broadcast past roughly 410 s and the ONNX
 * runtime aborts the whole process instead of raising, so every path that
 * reaches a recognizer must stay far below that.
 */
export declare const MAX_ASR_CHUNK_MS = 60000;
export declare function mergeSpeechBlocks(blocks: readonly SpeechBlock[], durationMs: number): SpeechRegion[];
export declare function splitSpeechRegions(regions: readonly SpeechRegion[]): SpeechRegion[];
