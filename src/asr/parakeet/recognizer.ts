import { createRequire } from "node:module";
import type { OfflineRecognizer, OfflineRecognizerResult } from "sherpa-onnx-node";
import { MAX_ASR_CHUNK_MS } from "../vad-regions.js";
import { FunAsrError } from "../funasr/errors.js";
import type { FunAsrChunkDraft } from "../funasr/pipeline.js";
import type { ParakeetSession } from "./recycle.js";
import { parakeetChunkText } from "./text.js";

const require = createRequire(import.meta.url);

const SAMPLE_RATE = 16_000;
const DEFAULT_THREADS = 2;

/**
 * The transducer encoder allocates memory proportional to the decoded span and
 * its relative-position encoding aborts the process when the span exceeds its
 * broadcast bound. Reject an oversized span here so the Worker reports a
 * bounded inference failure instead of the runtime killing the process.
 */
const MAX_INPUT_SAMPLES = (MAX_ASR_CHUNK_MS * SAMPLE_RATE) / 1_000;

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

/** A Parakeet recognizer is one recyclable encoder session. */
export type ParakeetRecognizer = ParakeetSession;

interface SherpaModule {
  readonly OfflineRecognizer: new (config: unknown) => OfflineRecognizer;
}

function loadSherpa(): SherpaModule {
  try {
    return require("sherpa-onnx-node") as SherpaModule;
  } catch (error) {
    throw new FunAsrError("MODEL_LOAD_FAILED", "sherpa-onnx runtime is unavailable", { cause: error });
  }
}

function recognizerConfig(paths: ParakeetAssetPaths, numThreads: number): unknown {
  return {
    featConfig: { sampleRate: SAMPLE_RATE, featureDim: 80 },
    modelConfig: {
      transducer: { encoder: paths.encoderPath, decoder: paths.decoderPath, joiner: paths.joinerPath },
      tokens: paths.tokensPath,
      numThreads,
      provider: "cpu",
      debug: 0,
    },
    decodingMethod: "greedy_search",
  };
}

function resultDraft(result: OfflineRecognizerResult, samples: number): FunAsrChunkDraft {
  const durationMs = Math.max(1, Math.round((samples / SAMPLE_RATE) * 1_000));
  const text = parakeetChunkText({
    tokens: result.tokens ?? [],
    timestamps: result.timestamps ?? [],
  }, durationMs);
  return {
    featureFrames: Math.max(1, Math.round(samples / 160)),
    frontendMs: 0,
    inferenceMs: 0,
    puncInput: text.puncInput,
    punctuation: text.punctuation,
    rawText: text.rawText,
    timestampsMs: text.timestampsMs,
    tokenCount: text.tokens.length,
    tokens: text.tokens,
  };
}

/**
 * Loads a transducer recognizer for one audio span. The caller recycles it
 * through `createParakeetSessionRecycler`; `close` releases the native session.
 * NeMo v3 checkpoints emit casing and punctuation, so no separate punctuator is
 * loaded for this engine.
 */
export async function loadParakeetRecognizer(
  config: ParakeetRecognizerConfig,
): Promise<ParakeetRecognizer> {
  const sherpa = loadSherpa();
  const numThreads = config.numThreads ?? DEFAULT_THREADS;
  let recognizer: OfflineRecognizer | undefined;
  try {
    recognizer = new sherpa.OfflineRecognizer(recognizerConfig(config.paths, numThreads));
  } catch (error) {
    throw new FunAsrError("MODEL_LOAD_FAILED", "Parakeet recognizer failed to load", { cause: error });
  }
  return {
    async close() {
      // Dropping the last reference lets the native recognizer, and the arena
      // its encoder grew, be collected before the next session loads.
      recognizer = undefined;
    },
    async recognize(samples: Float32Array): Promise<FunAsrChunkDraft> {
      if (!(samples instanceof Float32Array) || samples.length === 0) {
        throw new FunAsrError("MODEL_INFERENCE_FAILED", "Parakeet received empty audio");
      }
      if (samples.length > MAX_INPUT_SAMPLES) {
        throw new FunAsrError(
          "RESOURCE_LIMIT",
          "Parakeet input exceeds the recognizer chunk bound",
        );
      }
      const live = recognizer;
      if (live === undefined) throw new FunAsrError("MODEL_LOAD_FAILED", "Parakeet recognizer is closed");
      const stream = live.createStream();
      stream.acceptWaveform({ samples, sampleRate: SAMPLE_RATE });
      const started = performance.now();
      let result: OfflineRecognizerResult;
      try {
        live.decode(stream);
        result = live.getResult(stream);
      } catch (error) {
        if (error instanceof FunAsrError) throw error;
        throw new FunAsrError("MODEL_INFERENCE_FAILED", "Parakeet recognition failed", { cause: error });
      }
      const inferenceMs = performance.now() - started;
      return { ...resultDraft(result, samples.length), inferenceMs };
    },
  };
}
