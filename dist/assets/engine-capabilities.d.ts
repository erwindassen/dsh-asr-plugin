import type { AsrEngine, ProcessingMode } from "./processing-identity-types.js";
export type EngineAssetSource = "manifest-pack" | "os-managed-pinned-native-inventory";
export type EngineSessionRecycler = "none" | "parakeet";
export interface EngineCapabilities {
    /** True when the recognition model emits its own punctuation, so no punctuation pack is used. */
    readonly selfPunctuating: boolean;
    /** Recognition pack bundled in the asset manifest; null when the engine has no manifest pack. */
    readonly bundledRecognitionPack: "base" | "parakeet" | null;
    /** True when recognition consumes the shared fbank native addon. */
    readonly needsSharedFbankForRecognition: boolean;
    /** True when the selected processing mode needs a punctuation pack. */
    readonly needsPunctuationPack: (mode: ProcessingMode) => boolean;
    /** Worker reuse policy across sessions. */
    readonly sessionRecycler: EngineSessionRecycler;
    /** Where the engine's artifacts come from. */
    readonly assetSource: EngineAssetSource;
}
export declare function isAsrEngine(value: unknown): value is AsrEngine;
/** Capability record for a known engine. Unknown engines fail closed. */
export declare function engineCapabilities(engine: AsrEngine): EngineCapabilities;
export declare function usesManifestAssets(engine: AsrEngine): boolean;
export declare function selfPunctuating(engine: AsrEngine): boolean;
export declare function bundledRecognitionPack(engine: AsrEngine): "base" | "parakeet" | null;
export declare function needsSharedFbankForRecognition(engine: AsrEngine): boolean;
export declare function needsPunctuationPack(mode: ProcessingMode, engine: AsrEngine): boolean;
export declare function sessionRecycler(engine: AsrEngine): EngineSessionRecycler;
