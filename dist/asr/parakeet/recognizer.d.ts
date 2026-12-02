import type { ParakeetSession } from "./recycle.js";
export interface ParakeetAssetPaths {
    readonly decoderPath: string;
    readonly encoderPath: string;
    readonly joinerPath: string;
    readonly tokensPath: string;
}
export interface ParakeetRecognizerConfig {
    readonly numThreads?: number;
    readonly paths: ParakeetAssetPaths;
}
export interface ParakeetRecognizer extends ParakeetSession {
    /** Pre-decodes the encoder graph through ONNX Runtime and frees the arena. */
    readonly preEncoded: boolean;
}
/**
 * Loads a transducer recognizer for one audio span. The caller recycles it
 * through `createParakeetSessionRecycler`; `close` releases the native session.
 * NeMo v3 checkpoints emit casing and punctuation, so no separate punctuator is
 * loaded for this engine.
 */
export declare function loadParakeetRecognizer(config: ParakeetRecognizerConfig): Promise<ParakeetRecognizer>;
