import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * Qualification evidence for the native Apple Speech artifacts. This is opt-in
 * because it needs macOS 26+, Xcode 27.3-built artifacts and (for the speech
 * tests) the `say` voice assets used to synthesize fixtures at run time.
 *
 *   DSH_RUN_APPLE_SPEECH_NATIVE=1 pnpm exec vitest run tests/integration/apple-speech-native.spec.ts
 *
 * Set DSH_RUN_APPLE_SPEECH_SOAK=1 to include the 100-utterance RSS check.
 */

interface AppleSpeechRun {
  readonly text: string;
  readonly startMs: number;
  readonly endMs: number;
}

interface AppleSpeechTranscript {
  readonly text: string;
  readonly confidence: number;
  readonly runs: readonly AppleSpeechRun[];
}

interface AppleSpeechRecognizer {
  open(): Promise<void>;
  close(): Promise<void>;
  transcribe(
    samples: Float32Array,
    options?: { readonly language?: string; readonly timeoutMs?: number },
  ): Promise<AppleSpeechTranscript>;
}

interface AppleSpeechAddon {
  /** The contract names the module `AppleSpeech`; direct exports and the alias are identical. */
  readonly AppleSpeech: AppleSpeechAddon;
  readonly describe: () => {
    readonly apiVersion: number;
    readonly osVersion: string;
    readonly osBuild: string;
  };
  readonly Recognizer: new (locale: string) => AppleSpeechRecognizer;
}

interface LocaleInventory {
  readonly osVersion: string;
  readonly osBuild: string;
  readonly supported: readonly string[];
  readonly installed: readonly string[];
}

interface LocaleCliError {
  readonly event: "error";
  readonly locale: string;
  readonly code: string;
  readonly message: string;
}

interface LocaleCliResult {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

const enabled = process.env.DSH_RUN_APPLE_SPEECH_NATIVE === "1"
  && process.platform === "darwin"
  && process.arch === "arm64";
const suite = describe.skipIf(!enabled);
const addonPath = resolve(
  process.env.DSH_APPLE_SPEECH_ADDON ?? "dist/native/darwin-arm64/apple-speech.node",
);
const localeCliPath = resolve(
  process.env.DSH_APPLE_SPEECH_LOCALE_CLI ?? "dist/native/darwin-arm64/dsh-asr-apple-locale",
);
const require = createRequire(import.meta.url);

const ENGLISH_TEXT = "Hello, this is a test of the Apple Speech Recognizer. The quick brown fox jumps over the lazy dog.";
const MANDARIN_TEXT = "你好，这是苹果语音识别测试。今天天气很好。";

function requireAddon(): AppleSpeechAddon {
  const loaded: unknown = require(addonPath);
  if (typeof loaded !== "object" || loaded === null) {
    throw new Error(`Apple Speech addon at ${addonPath} did not export an object`);
  }
  const candidate = loaded as Partial<AppleSpeechAddon>;
  if (typeof candidate.describe !== "function" || typeof candidate.Recognizer !== "function") {
    throw new Error(`Apple Speech addon at ${addonPath} does not expose describe and Recognizer`);
  }
  return loaded as AppleSpeechAddon;
}

function runLocaleCli(args: readonly string[]): LocaleCliResult {
  const result = spawnSync(localeCliPath, [...args], { encoding: "utf8", timeout: 60_000 });
  if (result.error !== undefined) throw result.error;
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function parseLocaleInventory(text: string): LocaleInventory {
  const value: unknown = JSON.parse(text);
  if (typeof value !== "object" || value === null) throw new Error("Locale inventory is not an object");
  const record = value as Record<string, unknown>;
  const { osVersion, osBuild, supported, installed } = record;
  if (typeof osVersion !== "string" || typeof osBuild !== "string") {
    throw new Error("Locale inventory is missing OS metadata");
  }
  if (!Array.isArray(supported) || !supported.every((entry) => typeof entry === "string")) {
    throw new Error("Locale inventory has an invalid supported locale list");
  }
  if (!Array.isArray(installed) || !installed.every((entry) => typeof entry === "string")) {
    throw new Error("Locale inventory has an invalid installed locale list");
  }
  return { osVersion, osBuild, supported, installed };
}

function parseJsonLines<T>(text: string): T[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as unknown as T);
}

function availableVoiceCatalog(): string | null {
  const result = spawnSync("say", ["-v", "?"], { encoding: "utf8", timeout: 15_000 });
  if (result.error !== undefined || result.status !== 0) return null;
  return result.stdout;
}

function findVoice(catalog: string | null, locale: string, preferred: readonly string[]): string | null {
  if (catalog === null) return null;
  const lines = catalog.split(/\r?\n/);
  for (const candidate of preferred) {
    const present = lines.some((line) => {
      const trimmed = line.trimStart();
      const startsWithCandidate = trimmed.startsWith(`${candidate} `) || trimmed.startsWith(`${candidate}(`);
      return startsWithCandidate && trimmed.includes(` ${locale} `);
    });
    if (present) return candidate;
  }
  return null;
}

function synthesizeSpeech(voice: string, text: string, targetWav: string): void {
  const aiffPath = `${targetWav}.aiff`;
  const say = spawnSync("say", ["-v", voice, "-o", aiffPath, text], { encoding: "utf8", timeout: 30_000 });
  if (say.error !== undefined) throw say.error;
  if (say.status !== 0) throw new Error(`say failed: ${say.stderr.trim()}`);
  const convert = spawnSync(
    "afconvert",
    ["-f", "WAVE", "-d", "LEF32@16000", "-c", "1", aiffPath, targetWav],
    { encoding: "utf8", timeout: 30_000 },
  );
  rmSync(aiffPath, { force: true });
  if (convert.error !== undefined) throw convert.error;
  if (convert.status !== 0) throw new Error(`afconvert failed: ${convert.stderr.trim()}`);
}

function readWavSamples(path: string): Float32Array {
  const wav = readFileSync(path);
  if (wav.length < 12 || wav.toString("ascii", 0, 4) !== "RIFF" || wav.toString("ascii", 8, 12) !== "WAVE") {
    throw new Error(`Fixture at ${path} is not a RIFF/WAVE file`);
  }
  let offset = 12;
  let format: { audioFormat: number; channels: number; sampleRate: number; bits: number } | null = null;
  let dataOffset = -1;
  let dataSize = 0;
  while (offset + 8 <= wav.length) {
    const id = wav.toString("ascii", offset, offset + 4);
    const size = wav.readUInt32LE(offset + 4);
    const body = offset + 8;
    if (id === "fmt ") {
      format = {
        audioFormat: wav.readUInt16LE(body),
        channels: wav.readUInt16LE(body + 2),
        sampleRate: wav.readUInt32LE(body + 4),
        bits: wav.readUInt16LE(body + 14),
      };
    } else if (id === "data") {
      dataOffset = body;
      dataSize = size;
      break;
    }
    offset = body + size + (size & 1);
  }
  if (format === null || dataOffset < 0 || dataOffset + dataSize > wav.length) {
    throw new Error(`Fixture at ${path} lacks a complete fmt/data chunk pair`);
  }
  if (format.audioFormat !== 3 || format.channels !== 1 || format.sampleRate !== 16_000 || format.bits !== 32) {
    throw new Error(
      `Fixture at ${path} is not 16 kHz mono Float32 PCM: ${JSON.stringify(format)}`,
    );
  }
  const samples = new Float32Array(dataSize / 4);
  for (let index = 0; index < samples.length; index += 1) {
    samples[index] = wav.readFloatLE(dataOffset + index * 4);
  }
  return samples;
}

async function expectAppleError(operation: Promise<unknown>, code: string): Promise<Error> {
  try {
    await operation;
  } catch (error: unknown) {
    expect(error).toBeInstanceOf(Error);
    expect((error as { readonly code?: unknown }).code).toBe(code);
    return error as Error;
  }
  throw new Error(`Expected Apple Speech operation to reject with ${code}`);
}

suite("Apple Speech native integration", () => {
  let addon: AppleSpeechAddon | undefined;
  let inventory: LocaleInventory | undefined;
  let fixtureDirectory = "";
  let englishSamples: Float32Array | undefined;
  let mandarinSamples: Float32Array | undefined;

  beforeAll(async () => {
    if (!existsSync(addonPath)) {
      throw new Error(`Missing Apple Speech addon at ${addonPath}; run scripts/build-apple-speech.mjs first`);
    }
    if (!existsSync(localeCliPath)) {
      throw new Error(`Missing Apple Speech locale helper at ${localeCliPath}; run scripts/build-apple-speech.mjs first`);
    }
    addon = requireAddon();
    const listed = runLocaleCli(["locales", "--json"]);
    if (listed.status !== 0) {
      throw new Error(`Locale inventory failed with exit ${String(listed.status)}: ${listed.stderr.trim()}`);
    }
    inventory = parseLocaleInventory(listed.stdout);
    fixtureDirectory = await mkdtemp(join(tmpdir(), "dsh-apple-speech-native-"));
    const catalog = availableVoiceCatalog();
    const englishVoice = process.env.DSH_APPLE_SPEECH_EN_VOICE?.trim()
      || findVoice(catalog, "en_US", ["Samantha", "Alex"]);
    if (englishVoice !== null && englishVoice.length > 0) {
      const englishWav = join(fixtureDirectory, "english.wav");
      synthesizeSpeech(englishVoice, ENGLISH_TEXT, englishWav);
      englishSamples = readWavSamples(englishWav);
    }
    const mandarinVoice = process.env.DSH_APPLE_SPEECH_ZH_VOICE?.trim()
      || findVoice(catalog, "zh_CN", ["Tingting", "Meijia"]);
    if (mandarinVoice !== null && mandarinVoice.length > 0) {
      const mandarinWav = join(fixtureDirectory, "mandarin.wav");
      synthesizeSpeech(mandarinVoice, MANDARIN_TEXT, mandarinWav);
      mandarinSamples = readWavSamples(mandarinWav);
    }
  }, 120_000);

  afterAll(async () => {
    if (fixtureDirectory.length > 0) {
      await rm(fixtureDirectory, { force: true, recursive: true });
    }
  });

  it("reports consistent API metadata and locale inventory", () => {
    const loaded = addon;
    const listed = inventory;
    if (loaded === undefined || listed === undefined) throw new Error("Apple Speech suite did not initialize");
    expect(loaded.AppleSpeech).toBe(loaded);
    const description = loaded.describe();
    expect(description.apiVersion).toBe(1);
    expect(description.osVersion).toMatch(/^\d+\.\d+(\.\d+)?$/u);
    expect(description.osBuild.length).toBeGreaterThan(0);
    expect(listed.osVersion).toBe(description.osVersion);
    expect(listed.osBuild).toBe(description.osBuild);
    expect(listed.supported).toContain("en_US");
    expect(listed.supported).toContain("zh_CN");
    expect(listed.installed.length).toBeGreaterThan(0);
    for (const locale of listed.installed) expect(listed.supported).toContain(locale);
    expect([...listed.supported]).toEqual([...listed.supported].sort());
    expect([...listed.installed]).toEqual([...listed.installed].sort());
  });

  it("rejects non-qualified install locales with a JSON error and exit code 2", () => {
    const result = runLocaleCli(["install", "xx_XX", "--json"]);
    expect(result.status).toBe(2);
    const events = parseJsonLines<LocaleCliError>(result.stdout);
    expect(events.length).toBeGreaterThan(0);
    const error = events.at(-1);
    expect(error).toBeDefined();
    expect(error?.event).toBe("error");
    expect(error?.locale).toBe("xx_XX");
    expect(error?.code).toBe("LOCALE_NOT_ALLOWED");
    expect(error?.message.length).toBeGreaterThan(0);
  });

  it("transcribes English speech with timed runs and releases the recognizer", async (context) => {
    const loaded = addon;
    const samples = englishSamples;
    if (loaded === undefined) throw new Error("Apple Speech suite did not initialize");
    if (samples === undefined) {
      context.skip("No en_US speech voice is available to synthesize the fixture");
      return;
    }
    const recognizer = new loaded.Recognizer("en_US");
    await recognizer.open();
    const transcript = await recognizer.transcribe(samples);
    const text = transcript.text.toLocaleLowerCase("en-US");
    expect(text).toContain("hello");
    expect(text).toContain("apple speech");
    expect(text).toContain("quick brown fox");
    expect(text).toContain("lazy dog");
    expect(transcript.confidence).toBeGreaterThan(0.5);
    expect(transcript.confidence).toBeLessThanOrEqual(1);
    expect(transcript.runs.length).toBeGreaterThan(3);
    expect(transcript.runs.map((run) => run.text).join("")).toBe(transcript.text);
    const durationMs = (samples.length / 16_000) * 1000;
    let previousStart = 0;
    for (const run of transcript.runs) {
      expect(run.text.length).toBeGreaterThan(0);
      expect(Number.isInteger(run.startMs)).toBe(true);
      expect(Number.isInteger(run.endMs)).toBe(true);
      expect(run.startMs).toBeGreaterThanOrEqual(previousStart);
      expect(run.endMs).toBeGreaterThanOrEqual(run.startMs);
      expect(run.endMs).toBeLessThanOrEqual(Math.ceil(durationMs) + 2_000);
      previousStart = run.startMs;
    }
    await recognizer.close();
    await recognizer.close();
    await expectAppleError(recognizer.transcribe(samples), "APPLE_SPEECH_FAILED");
  }, 60_000);

  it("transcribes Mandarin speech when the zh_CN asset and voice are present", async (context) => {
    const loaded = addon;
    const listed = inventory;
    const samples = mandarinSamples;
    if (loaded === undefined || listed === undefined) throw new Error("Apple Speech suite did not initialize");
    if (samples === undefined) {
      context.skip("No zh_CN speech voice is available to synthesize the fixture");
      return;
    }
    if (!listed.installed.includes("zh_CN")) {
      context.skip("The zh_CN Apple Speech asset is not installed; run the locale helper install zh_CN --json");
      return;
    }
    const recognizer = new loaded.Recognizer("zh_CN");
    await recognizer.open();
    const transcript = await recognizer.transcribe(samples);
    expect(transcript.text).toContain("你好");
    expect(transcript.text).toContain("苹果语音识别测试");
    expect(transcript.text).toContain("今天天气很好");
    expect(transcript.confidence).toBeGreaterThan(0.5);
    expect(transcript.confidence).toBeLessThanOrEqual(1);
    expect(transcript.runs.length).toBeGreaterThan(3);
    expect(transcript.runs.map((run) => run.text).join("")).toBe(transcript.text);
    const durationMs = (samples.length / 16_000) * 1000;
    for (const run of transcript.runs) {
      expect(run.startMs).toBeGreaterThanOrEqual(0);
      expect(run.endMs).toBeGreaterThanOrEqual(run.startMs);
      expect(run.endMs).toBeLessThanOrEqual(Math.ceil(durationMs) + 2_000);
    }
    await recognizer.close();
  }, 60_000);

  it("maps locale, input and timeout failures to stable error codes", async (context) => {
    const loaded = addon;
    const samples = englishSamples;
    if (loaded === undefined) throw new Error("Apple Speech suite did not initialize");
    if (samples === undefined) {
      context.skip("No en_US speech voice is available to synthesize the fixture");
      return;
    }
    const unsupported = new loaded.Recognizer("xx_XX");
    await expectAppleError(unsupported.open(), "APPLE_SPEECH_LOCALE_UNAVAILABLE");
    await expect(unsupported.close()).resolves.toBeUndefined();

    const unopened = new loaded.Recognizer("en_US");
    await expectAppleError(unopened.transcribe(samples), "APPLE_SPEECH_FAILED");
    expect(() => unopened.transcribe(new Float32Array(0))).toThrow(TypeError);
    expect(() => unopened.transcribe([] as unknown as Float32Array)).toThrow(TypeError);
    await expect(unopened.close()).resolves.toBeUndefined();

    const recognizer = new loaded.Recognizer("en_US");
    await recognizer.open();
    await expectAppleError(
      recognizer.transcribe(samples, { language: "zh_CN" }),
      "APPLE_SPEECH_LOCALE_UNAVAILABLE",
    );
    await expectAppleError(recognizer.transcribe(samples, { timeoutMs: 1 }), "APPLE_SPEECH_TIMEOUT");
    const recovered = await recognizer.transcribe(samples);
    expect(recovered.text.toLocaleLowerCase("en-US")).toContain("hello");
    expect(recovered.runs.length).toBeGreaterThan(3);
    await recognizer.close();
  }, 60_000);

  it("serializes queued work and keeps the event loop responsive", async (context) => {
    const loaded = addon;
    const samples = englishSamples;
    if (loaded === undefined) throw new Error("Apple Speech suite did not initialize");
    if (samples === undefined) {
      context.skip("No en_US speech voice is available to synthesize the fixture");
      return;
    }
    const recognizer = new loaded.Recognizer("en_US");
    await recognizer.open();
    let timerFired = false;
    const timer = setTimeout(() => {
      timerFired = true;
    }, 5);
    const first = recognizer.transcribe(samples);
    const second = recognizer.transcribe(samples);
    const closes = recognizer.close();
    const [firstResult, secondResult] = await Promise.all([first, second]);
    await closes;
    clearTimeout(timer);
    expect(timerFired).toBe(true);
    expect(firstResult.text).toBe(secondResult.text);
    expect(firstResult.runs).toEqual(secondResult.runs);
    await expectAppleError(recognizer.transcribe(samples), "APPLE_SPEECH_FAILED");
  }, 60_000);

  it("supports concurrent recognizers for the same locale", async (context) => {
    const loaded = addon;
    const samples = englishSamples;
    if (loaded === undefined) throw new Error("Apple Speech suite did not initialize");
    if (samples === undefined) {
      context.skip("No en_US speech voice is available to synthesize the fixture");
      return;
    }
    const first = new loaded.Recognizer("en_US");
    const second = new loaded.Recognizer("en_US");
    await Promise.all([first.open(), second.open()]);
    const [firstResult, secondResult] = await Promise.all([
      first.transcribe(samples),
      second.transcribe(samples),
    ]);
    expect(firstResult.text).toBe(secondResult.text);
    expect(firstResult.runs.length).toBeGreaterThan(3);
    await Promise.all([first.close(), second.close()]);
    const reopened = new loaded.Recognizer("en_US");
    await reopened.open();
    const third = await reopened.transcribe(samples);
    expect(third.text).toBe(firstResult.text);
    await reopened.close();
  }, 60_000);

  it.skipIf(process.env.DSH_RUN_APPLE_SPEECH_SOAK !== "1")(
    "keeps RSS bounded across 100 utterances",
    async (context) => {
      const loaded = addon;
      const samples = englishSamples;
      if (loaded === undefined) throw new Error("Apple Speech suite did not initialize");
      if (samples === undefined) {
        context.skip("No en_US speech voice is available to synthesize the fixture");
        return;
      }
      const recognizer = new loaded.Recognizer("en_US");
      await recognizer.open();
      for (let warmUp = 0; warmUp < 5; warmUp += 1) {
        await recognizer.transcribe(samples);
      }
      const baselineMeasurements: number[] = [];
      for (let sample = 0; sample < 5; sample += 1) {
        baselineMeasurements.push(process.memoryUsage().rss);
        await recognizer.transcribe(samples);
      }
      const measurements: number[] = [];
      for (let utterance = 0; utterance < 100; utterance += 1) {
        const transcript = await recognizer.transcribe(samples);
        expect(transcript.runs.length).toBeGreaterThan(3);
        measurements.push(process.memoryUsage().rss);
      }
      await recognizer.close();
      const average = (values: readonly number[]): number =>
        values.reduce((total, value) => total + value, 0) / values.length;
      const baseline = average(baselineMeasurements);
      const final = average(measurements.slice(-10));
      expect(final).toBeLessThan(baseline + 64 * 1024 * 1024);
    },
    180_000,
  );
});
