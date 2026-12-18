import { describe, expect, it } from "vitest";

import { FunAsrError } from "../../src/asr/funasr/errors.js";
import {
  APPLE_SPEECH_ADDON_FILE,
  appleSpeechAddonPath,
  loadAppleRecognizer,
  type AppleSpeechAddon,
  type AppleSpeechRecognizerHandle,
  type AppleSpeechTranscript,
  type AppleTranscribeOptions,
} from "../../src/asr/apple/recognizer.js";
import { MAX_ASR_CHUNK_MS } from "../../src/asr/vad-regions.js";

const SAMPLES = new Float32Array(4_000);

interface FakeState {
  locale: string;
  opened: number;
  closed: number;
  samples: Float32Array[];
  options: Array<AppleTranscribeOptions | undefined>;
  transcript: AppleSpeechTranscript;
}

function fakeAddon(overrides: {
  constructorError?: unknown;
  openError?: unknown;
  transcribeError?: unknown;
  closeError?: unknown;
  transcript?: AppleSpeechTranscript;
} = {}): { addon: AppleSpeechAddon; state: FakeState } {
  const state: FakeState = {
    locale: "",
    opened: 0,
    closed: 0,
    samples: [],
    options: [],
    transcript: overrides.transcript ?? {
      text: "hello world.",
      runs: [{ text: "hello world.", startMs: 20, endMs: 220 }],
    },
  };
  class FakeRecognizer implements AppleSpeechRecognizerHandle {
    constructor(locale: string) {
      if (overrides.constructorError !== undefined) throw overrides.constructorError;
      state.locale = locale;
    }
    async open(): Promise<void> {
      if (overrides.openError !== undefined) throw overrides.openError;
      state.opened += 1;
    }
    async transcribe(samples: Float32Array, options?: AppleTranscribeOptions): Promise<AppleSpeechTranscript> {
      if (overrides.transcribeError !== undefined) throw overrides.transcribeError;
      state.samples.push(samples);
      state.options.push(options);
      return state.transcript;
    }
    async close(): Promise<void> {
      state.closed += 1;
      if (overrides.closeError !== undefined) throw overrides.closeError;
    }
  }
  return { addon: { Recognizer: FakeRecognizer }, state };
}

function coded(code: string): Error {
  return Object.assign(new Error(code), { code });
}

async function failure(input: Promise<unknown>): Promise<FunAsrError> {
  try {
    await input;
  } catch (error) {
    expect(error).toBeInstanceOf(FunAsrError);
    return error as FunAsrError;
  }
  throw new Error("Expected a failure");
}

describe("appleSpeechAddonPath", () => {
  it("resolves the pinned addon beside the other native addons", () => {
    expect(appleSpeechAddonPath("/pkg/dist")).toBe(
      `/pkg/dist/native/${process.platform}-${process.arch}/${APPLE_SPEECH_ADDON_FILE}`);
    expect(APPLE_SPEECH_ADDON_FILE).toBe("apple-speech.node");
  });
});

describe("loadAppleRecognizer", () => {
  it("opens the locale, forwards transcription hints and shapes a FunASR-compatible draft", async () => {
    const { addon, state } = fakeAddon();
    const recognizer = await loadAppleRecognizer({
      addonPath: "unused", locale: "zh_CN", language: "zh-CN", timeoutMs: 12_000, addon,
    });
    expect(state.locale).toBe("zh_CN");
    expect(state.opened).toBe(1);
    const draft = await recognizer.recognize(SAMPLES);
    expect(state.samples).toHaveLength(1);
    expect(state.samples[0]).toBe(SAMPLES);
    expect(state.options[0]).toEqual({ language: "zh-CN", timeoutMs: 12_000 });
    expect(draft.tokens).toEqual(["hello", "world"]);
    expect(draft.punctuation!.ids).toHaveLength(draft.tokens.length);
    expect(draft.punctuation!.list[0]).toBe("_");
    expect(draft.punctuation!.list[draft.punctuation!.ids[1]!]).toBe(".");
    expect(draft.timestampsMs).toHaveLength(draft.tokens.length);
    expect(draft.tokens).toEqual(["hello", "world"]);
    expect(draft.tokens).toHaveLength(draft.tokenCount);
    expect(draft.featureFrames).toBe(25);
    expect(draft.frontendMs).toBe(0);
    expect(draft.inferenceMs).toBeGreaterThanOrEqual(0);
    await recognizer.close();
    expect(state.closed).toBe(1);
  });

  it("omits the transcribe options when no hint is configured", async () => {
    const { addon, state } = fakeAddon();
    const recognizer = await loadAppleRecognizer({ addonPath: "unused", locale: "en_US", addon });
    await recognizer.recognize(SAMPLES);
    expect(state.options[0]).toBeUndefined();
    await recognizer.close();
  });

  it("closes once and rejects calls after close", async () => {
    const { addon, state } = fakeAddon();
    const recognizer = await loadAppleRecognizer({ addonPath: "unused", locale: "en_US", addon });
    await recognizer.close();
    await recognizer.close();
    expect(state.closed).toBe(1);
    const error = await failure(recognizer.recognize(SAMPLES));
    expect(error.code).toBe("MODEL_LOAD_FAILED");
    expect(error.message).toMatch(/is closed/);
    expect(state.samples).toHaveLength(0);
  });

  it("rejects empty, foreign and oversized audio before calling the addon", async () => {
    const { addon, state } = fakeAddon();
    const recognizer = await loadAppleRecognizer({ addonPath: "unused", locale: "en_US", addon });
    expect((await failure(recognizer.recognize(new Float32Array(0)))).message).toMatch(/empty audio/);
    expect((await failure(recognizer.recognize([0.1] as unknown as Float32Array))).message)
      .toMatch(/empty audio/);
    const oversized = new Float32Array((MAX_ASR_CHUNK_MS * 16_000) / 1_000 + 1);
    const error = await failure(recognizer.recognize(oversized));
    expect(error.code).toBe("RESOURCE_LIMIT");
    expect(state.samples).toHaveLength(0);
    await recognizer.close();
  });

  it("maps load failures to MODEL_LOAD_FAILED and preserves the cause", async () => {
    const unsupported = await failure(loadAppleRecognizer({
      addonPath: "unused", locale: "en_US",
      addon: fakeAddon({ constructorError: coded("APPLE_SPEECH_UNSUPPORTED_OS") }).addon,
    }));
    expect(unsupported.code).toBe("MODEL_LOAD_FAILED");
    expect(unsupported.message).toMatch(/unavailable on this macOS version/);
    expect((unsupported.cause as Error).message).toBe("APPLE_SPEECH_UNSUPPORTED_OS");

    const locale = await failure(loadAppleRecognizer({
      addonPath: "unused", locale: "fr_FR",
      addon: fakeAddon({ constructorError: coded("APPLE_SPEECH_LOCALE_UNAVAILABLE") }).addon,
    }));
    expect(locale.code).toBe("MODEL_LOAD_FAILED");
    expect(locale.message).toMatch(/locale is unavailable/);

    const opening = fakeAddon({ openError: coded("APPLE_SPEECH_FAILED") });
    const openFailure = await failure(loadAppleRecognizer({
      addonPath: "unused", locale: "en_US", addon: opening.addon,
    }));
    expect(openFailure.code).toBe("MODEL_LOAD_FAILED");
    expect(openFailure.message).toMatch(/failed to load/);
    expect(opening.state.closed).toBe(1);

    const emptyLocale = await failure(loadAppleRecognizer({
      addonPath: "unused", locale: "", addon: fakeAddon().addon,
    }));
    expect(emptyLocale.code).toBe("MODEL_LOAD_FAILED");
    expect(emptyLocale.message).toMatch(/locale is unavailable/);

    const missing = await failure(loadAppleRecognizer({ addonPath: "", locale: "en_US" }));
    expect(missing.code).toBe("MODEL_LOAD_FAILED");
    expect(missing.message).toMatch(/failed to load/);

    const incompatible = await failure(loadAppleRecognizer({
      addonPath: "unused", locale: "en_US", addon: { Recognizer: 1 },
    }));
    expect(incompatible.code).toBe("MODEL_LOAD_FAILED");
    expect(incompatible.message).toMatch(/incompatible/);
  });

  it("maps inference failures without leaking native error codes", async () => {
    const timeout = fakeAddon({ transcribeError: coded("APPLE_SPEECH_TIMEOUT") });
    const timedOut = await loadAppleRecognizer({ addonPath: "unused", locale: "en_US", addon: timeout.addon });
    const timeoutError = await failure(timedOut.recognize(SAMPLES));
    expect(timeoutError.code).toBe("MODEL_INFERENCE_FAILED");
    expect(timeoutError.message).toMatch(/timed out/);

    const failed = fakeAddon({ transcribeError: coded("APPLE_SPEECH_FAILED") });
    const failedRecognizer = await loadAppleRecognizer({
      addonPath: "unused", locale: "en_US", addon: failed.addon,
    });
    const failedError = await failure(failedRecognizer.recognize(SAMPLES));
    expect(failedError.code).toBe("MODEL_INFERENCE_FAILED");
    expect(failedError.message).toBe("Apple Speech recognition failed");

    const unavailable = fakeAddon({ transcribeError: coded("APPLE_SPEECH_LOCALE_UNAVAILABLE") });
    const unavailableRecognizer = await loadAppleRecognizer({
      addonPath: "unused", locale: "en_US", addon: unavailable.addon,
    });
    expect((await failure(unavailableRecognizer.recognize(SAMPLES))).code).toBe("MODEL_LOAD_FAILED");

    const invalid = fakeAddon({ transcript: { text: "x", runs: "bad" } as unknown as AppleSpeechTranscript });
    const invalidRecognizer = await loadAppleRecognizer({
      addonPath: "unused", locale: "en_US", addon: invalid.addon,
    });
    const invalidError = await failure(invalidRecognizer.recognize(SAMPLES));
    expect(invalidError.code).toBe("MODEL_INFERENCE_FAILED");
    expect(invalidError.message).toMatch(/result is invalid/);
  });

  it("maps a failing native close to MODEL_LOAD_FAILED", async () => {
    const { addon } = fakeAddon({ closeError: coded("APPLE_SPEECH_FAILED") });
    const recognizer = await loadAppleRecognizer({ addonPath: "unused", locale: "en_US", addon });
    const error = await failure(recognizer.close());
    expect(error.code).toBe("MODEL_LOAD_FAILED");
    expect(error.message).toMatch(/failed to close/);
  });
});
