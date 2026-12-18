import { createRequire } from "node:module";
import { join } from "node:path";
import { FunAsrError } from "../funasr/errors.js";
import type { FunAsrRecognizer } from "../funasr/pipeline.js";
import { MAX_ASR_CHUNK_MS } from "../vad-regions.js";
import { appleChunkDraft } from "./text.js";
import type { AppleSpeechRun } from "./text.js";

const require = createRequire(import.meta.url);

const SAMPLE_RATE = 16_000;
const FRAME_SAMPLES = 160;
const MAX_INPUT_SAMPLES = (MAX_ASR_CHUNK_MS * SAMPLE_RATE) / 1_000;
export const APPLE_SPEECH_ADDON_FILE = "apple-speech.node";

export interface AppleSpeechTranscript {
  readonly text: string;
  readonly runs: readonly AppleSpeechRun[];
  readonly confidence?: number;
}

export interface AppleTranscribeOptions {
  readonly language?: string;
  readonly timeoutMs?: number;
}

/** The native recognizer surface exported by `apple-speech.node`. */
export interface AppleSpeechRecognizerHandle {
  open(): Promise<void>;
  transcribe(samples: Float32Array, options?: AppleTranscribeOptions): Promise<AppleSpeechTranscript>;
  close(): Promise<void>;
}

export interface AppleSpeechAddon {
  readonly Recognizer: new (locale: string) => AppleSpeechRecognizerHandle;
}

export interface AppleRecognizerConfig {
  readonly addonPath: string;
  readonly locale: string;
  /** BCP-47 transcription hint; the addon rejects values longer than 64 bytes. */
  readonly language?: string;
  readonly timeoutMs?: number;
  /** Test-only pre-resolved addon; production loads `addonPath`. */
  readonly addon?: unknown;
}

type ApplePhase = "load" | "inference" | "close";

function appleErrorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null || !("code" in error)) return undefined;
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" ? code : undefined;
}

/**
 * Translates the addon's `APPLE_SPEECH_*` failures into the Worker's existing
 * FunASR failure vocabulary so host error mapping and messages stay unchanged.
 */
function mapAppleError(error: unknown, phase: ApplePhase): FunAsrError {
  if (error instanceof FunAsrError) return error;
  const code = appleErrorCode(error);
  const options = { cause: error };
  if (code === "APPLE_SPEECH_UNSUPPORTED_OS") {
    return new FunAsrError("MODEL_LOAD_FAILED", "Apple Speech is unavailable on this macOS version", options);
  }
  if (code === "APPLE_SPEECH_LOCALE_UNAVAILABLE") {
    return new FunAsrError("MODEL_LOAD_FAILED", "Apple Speech locale is unavailable", options);
  }
  if (code === "APPLE_SPEECH_TIMEOUT") {
    return new FunAsrError("MODEL_INFERENCE_FAILED", "Apple Speech recognition timed out", options);
  }
  if (phase === "load") {
    return new FunAsrError("MODEL_LOAD_FAILED", "Apple Speech recognizer failed to load", options);
  }
  if (phase === "close") {
    return new FunAsrError("MODEL_LOAD_FAILED", "Apple Speech recognizer failed to close", options);
  }
  return new FunAsrError("MODEL_INFERENCE_FAILED", "Apple Speech recognition failed", options);
}

/**
 * The pinned addon ships beside the other native addons at
 * `<packagedNativeRoot>/native/<platform>-<arch>/apple-speech.node`.
 */
export function appleSpeechAddonPath(packagedNativeRoot: string): string {
  return join(packagedNativeRoot, "native", `${process.platform}-${process.arch}`, APPLE_SPEECH_ADDON_FILE);
}

function resolveAddon(config: AppleRecognizerConfig): AppleSpeechAddon {
  let loaded: unknown;
  if (config.addon !== undefined) {
    loaded = config.addon;
  } else {
    try {
      loaded = require(config.addonPath);
    } catch (error) {
      throw new FunAsrError("MODEL_LOAD_FAILED", "Apple Speech addon failed to load", { cause: error });
    }
  }
  if (typeof loaded !== "object" || loaded === null ||
    typeof (loaded as { Recognizer?: unknown }).Recognizer !== "function") {
    throw new FunAsrError("MODEL_LOAD_FAILED", "Apple Speech addon is incompatible");
  }
  return loaded as AppleSpeechAddon;
}

function transcribeOptions(config: AppleRecognizerConfig): AppleTranscribeOptions | undefined {
  const options: { language?: string; timeoutMs?: number } = {};
  if (config.language !== undefined) options.language = config.language;
  if (config.timeoutMs !== undefined) options.timeoutMs = config.timeoutMs;
  return Object.keys(options).length === 0 ? undefined : options;
}

/**
 * Loads the native Apple Speech addon, opens one recognizer for `locale` and
 * returns the same `recognize(samples)` contract as the other ASR engines.
 * Each call owns the recognizer until `close()`.
 */
export async function loadAppleRecognizer(config: AppleRecognizerConfig): Promise<FunAsrRecognizer> {
  if (typeof config.locale !== "string" || config.locale.length === 0) {
    throw new FunAsrError("MODEL_LOAD_FAILED", "Apple Speech locale is unavailable");
  }
  const addon = resolveAddon(config);
  let handle: AppleSpeechRecognizerHandle;
  try {
    handle = new addon.Recognizer(config.locale);
  } catch (error) {
    throw mapAppleError(error, "load");
  }
  try {
    await handle.open();
  } catch (error) {
    try {
      await handle.close();
    } catch {
      // The open failure is the actionable error; a failed cleanup is secondary.
    }
    throw mapAppleError(error, "load");
  }
  const options = transcribeOptions(config);
  let closed = false;
  return {
    async close(): Promise<void> {
      if (closed) return;
      closed = true;
      try {
        await handle.close();
      } catch (error) {
        throw mapAppleError(error, "close");
      }
    },
    async recognize(samples: Float32Array) {
      if (closed) {
        throw new FunAsrError("MODEL_LOAD_FAILED", "Apple Speech recognizer is closed");
      }
      if (!(samples instanceof Float32Array) || samples.length === 0) {
        throw new FunAsrError("MODEL_INFERENCE_FAILED", "Apple Speech received empty audio");
      }
      if (samples.length > MAX_INPUT_SAMPLES) {
        throw new FunAsrError("RESOURCE_LIMIT", "Apple Speech input exceeds the recognizer chunk bound");
      }
      const started = performance.now();
      let transcript: AppleSpeechTranscript;
      try {
        transcript = await handle.transcribe(samples, options);
      } catch (error) {
        throw mapAppleError(error, "inference");
      }
      const inferenceMs = Math.max(0, performance.now() - started);
      try {
        return appleChunkDraft(transcript, {
          durationMs: (samples.length * 1_000) / SAMPLE_RATE,
          featureFrames: Math.max(1, Math.round(samples.length / FRAME_SAMPLES)),
          inferenceMs,
        });
      } catch (error) {
        if (error instanceof FunAsrError) throw error;
        throw new FunAsrError("MODEL_INFERENCE_FAILED", "Apple Speech returned an invalid transcript",
          { cause: error });
      }
    },
  };
}
