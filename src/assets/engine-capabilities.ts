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

const ENGINE_CAPABILITIES: Readonly<Record<AsrEngine, EngineCapabilities>> = Object.freeze({
  paraformer: Object.freeze({
    selfPunctuating: false,
    bundledRecognitionPack: "base",
    needsSharedFbankForRecognition: true,
    needsPunctuationPack: (mode: ProcessingMode) => mode === "enhanced",
    sessionRecycler: "none",
    assetSource: "manifest-pack",
  } satisfies EngineCapabilities),
  parakeet: Object.freeze({
    selfPunctuating: true,
    bundledRecognitionPack: "parakeet",
    needsSharedFbankForRecognition: false,
    needsPunctuationPack: (_mode: ProcessingMode) => false,
    sessionRecycler: "parakeet",
    assetSource: "manifest-pack",
  } satisfies EngineCapabilities),
  apple: Object.freeze({
    selfPunctuating: true,
    bundledRecognitionPack: null,
    needsSharedFbankForRecognition: false,
    needsPunctuationPack: (_mode: ProcessingMode) => false,
    sessionRecycler: "none",
    assetSource: "os-managed-pinned-native-inventory",
  } satisfies EngineCapabilities),
});

export function isAsrEngine(value: unknown): value is AsrEngine {
  return typeof value === "string" && Object.hasOwn(ENGINE_CAPABILITIES, value);
}

/** Capability record for a known engine. Unknown engines fail closed. */
export function engineCapabilities(engine: AsrEngine): EngineCapabilities {
  if (!isAsrEngine(engine)) throw new TypeError(`Unsupported ASR engine: ${String(engine)}`);
  return ENGINE_CAPABILITIES[engine];
}

export function usesManifestAssets(engine: AsrEngine): boolean {
  return engineCapabilities(engine).assetSource === "manifest-pack";
}

export function selfPunctuating(engine: AsrEngine): boolean {
  return engineCapabilities(engine).selfPunctuating;
}

export function bundledRecognitionPack(engine: AsrEngine): "base" | "parakeet" | null {
  return engineCapabilities(engine).bundledRecognitionPack;
}

export function needsSharedFbankForRecognition(engine: AsrEngine): boolean {
  return engineCapabilities(engine).needsSharedFbankForRecognition;
}

export function needsPunctuationPack(mode: ProcessingMode, engine: AsrEngine): boolean {
  return engineCapabilities(engine).needsPunctuationPack(mode);
}

export function sessionRecycler(engine: AsrEngine): EngineSessionRecycler {
  return engineCapabilities(engine).sessionRecycler;
}
