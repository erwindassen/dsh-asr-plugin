import type { AsrEngine, ProcessingMode } from "../assets/processing-identity.js";
import {
  bundledRecognitionPack,
  needsPunctuationPack,
  usesManifestAssets,
} from "../assets/engine-capabilities.js";
import type { FunAsrPunctuator, FunAsrRecognizer } from "./funasr/pipeline.js";
import { createFunAsrRuntimeFactory } from "./funasr/factory.js";
import { loadParakeetRecognizer } from "./parakeet/recognizer.js";
import { loadAppleRecognizer } from "./apple/recognizer.js";
import { WorkerRuntimeError } from "../worker/worker-errors.js";

/**
 * Recognizer weights are family-specific; the shared acoustic assets (VAD,
 * speaker embedding) are language agnostic and belong to no engine.
 */
export function recognitionAssetIds(engine: AsrEngine): readonly string[] {
  switch (bundledRecognitionPack(engine)) {
    case "parakeet":
      return ["parakeet-encoder", "parakeet-decoder", "parakeet-joiner", "parakeet-tokens"];
    case "base":
      return ["asr-cmvn", "asr-config", "asr-model", "asr-tokens"];
    case null:
      // Apple Speech models are OS-managed and appear in no asset manifest.
      return [];
  }
}

/**
 * Self-punctuating engines never load the punctuation pack.
 */
export function punctuationAssetIds(mode: ProcessingMode, engine: AsrEngine): readonly string[] {
  return needsPunctuationPack(mode, engine) ? ["punc-config", "punc-model", "punc-tokens"] : [];
}

export interface EnginePaths {
  readonly asrCmvnPath: string;
  readonly asrConfigPath: string;
  readonly asrModelPath: string;
  readonly asrTokensPath: string;
  readonly fbankPath: string;
  readonly punctuationConfigPath?: string | undefined;
  readonly punctuationModelPath?: string | undefined;
  readonly punctuationTokensPath?: string | undefined;
  readonly parakeetDecoderPath: string;
  readonly parakeetEncoderPath: string;
  readonly parakeetJoinerPath: string;
  readonly parakeetTokensPath: string;
  /** Pinned native addon shipped beside the other addons (Apple Speech). */
  readonly appleAddonPath?: string | undefined;
  /** Verified locale the Apple Speech recognizer is opened with. */
  readonly appleSpeechLocale?: string | undefined;
}

export interface LoadedRecognitionEngine {
  readonly engine: AsrEngine;
  readonly recognizer: FunAsrRecognizer;
  readonly loadPunctuator: (() => Promise<FunAsrPunctuator>) | undefined;
  /**
   * Present for Parakeet: loads a fresh session for the recycler. The initial
   * recognizer is that first session, so a recycler never loads a second one
   * just to start.
   */
  readonly loadRecognizerSession: (() => Promise<FunAsrRecognizer>) | undefined;
}

/**
 * Loads the recognizer of the selected family once per Worker. The returned
 * punctuator loader is undefined for self-punctuating engines.
 */
export async function loadRecognitionEngine(
  engine: AsrEngine,
  paths: EnginePaths,
): Promise<LoadedRecognitionEngine> {
  if (!usesManifestAssets(engine)) {
    // Apple Speech: OS-managed models, pinned native addon, no manifest pack.
    return {
      engine,
      recognizer: await loadAppleRecognizer({
        addonPath: paths.appleAddonPath ?? "",
        locale: paths.appleSpeechLocale ?? "",
      }),
      loadPunctuator: undefined,
      loadRecognizerSession: undefined,
    };
  }
  if (bundledRecognitionPack(engine) === "parakeet") {
    const load = () => loadParakeetRecognizer({
      paths: {
        decoderPath: paths.parakeetDecoderPath,
        encoderPath: paths.parakeetEncoderPath,
        joinerPath: paths.parakeetJoinerPath,
        tokensPath: paths.parakeetTokensPath,
      },
    });
    return { engine, recognizer: await load(), loadPunctuator: undefined, loadRecognizerSession: load };
  }
  const factory = createFunAsrRuntimeFactory({
    asrCmvnPath: paths.asrCmvnPath,
    asrConfigPath: paths.asrConfigPath,
    asrModelPath: paths.asrModelPath,
    asrTokensPath: paths.asrTokensPath,
    fbankPath: paths.fbankPath,
    punctuationConfigPath: paths.punctuationConfigPath,
    punctuationModelPath: paths.punctuationModelPath,
    punctuationTokensPath: paths.punctuationTokensPath,
  });
  const load = factory.loadPunctuator;
  return {
    engine,
    recognizer: await factory.loadRecognizer(),
    loadPunctuator: load === undefined ? undefined : () => load(),
    loadRecognizerSession: undefined,
  };
}

export function requireEnginePath(
  paths: Readonly<Record<string, string>>,
  id: string,
): string {
  const path = paths[id];
  if (path === undefined) {
    throw new WorkerRuntimeError("ASSET_MISMATCH", "Required Worker asset is missing");
  }
  return path;
}
