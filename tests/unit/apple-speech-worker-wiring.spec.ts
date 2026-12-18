import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { createAppleProcessingIdentity } from "../../src/assets/processing-identity.js";
import { punctuationAssetIds, recognitionAssetIds } from "../../src/asr/recognition.js";
import { asrAssetIds } from "../../src/worker/asr-runtime.js";
import { loadWorkerAssets } from "../../src/worker/worker-assets.js";
import type { WorkerEntryConfig } from "../../src/worker/entry-config.js";
import { recordingAssetIds } from "../../src/recording/worker-runtime.js";

const temporaryDirectories: string[] = [];

async function writeFixture(root: string, relativePath: string, bytes: string): Promise<string> {
  const path = join(root, relativePath);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, bytes);
  return path;
}

async function createAppleWorkerFixture() {
  const root = await mkdtemp(join(tmpdir(), "dsh-asr-apple-worker-"));
  temporaryDirectories.push(root);
  const modelRoot = join(root, "data", "assets", "pack");
  const packagedNativeRoot = join(root, "plugin", "dist");
  const vadBytes = "vad model bytes";
  const vadModelPath = await writeFixture(modelRoot, "models/vad/model.onnx", vadBytes);
  const manifestPath = await writeFixture(
    packagedNativeRoot,
    "assets/manifest.json",
    JSON.stringify({
      schemaVersion: 2,
      algorithmRevision: "test-v1",
      assets: [{
        id: "vad-model",
        kind: "model",
        relativePath: "models/vad/model.onnx",
        byteLength: Buffer.byteLength(vadBytes),
        sha256: createHash("sha256").update(vadBytes).digest("hex"),
      }],
    }),
  );
  const config: WorkerEntryConfig = {
    modelRoot,
    packagedNativeRoot,
    manifestPath,
    managedAudioDirectory: join(root, "meetings"),
  };
  return { config, vadModelPath };
}

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) =>
    rm(directory, { force: true, recursive: true })));
});

describe("Apple Speech asset routing", () => {
  it("requires only the VAD model for one-off transcription and never native model packs", () => {
    expect(recognitionAssetIds("apple")).toEqual([]);
    expect(punctuationAssetIds("enhanced", "apple")).toEqual([]);
    expect(punctuationAssetIds("base", "apple")).toEqual([]);
    expect(asrAssetIds("apple", "enhanced")).toEqual(["vad-model"]);
    expect(asrAssetIds("apple", "base")).toEqual(["vad-model"]);
  });

  it("keeps the other engines' asset lists unchanged", () => {
    expect(recognitionAssetIds("parakeet")).toEqual([
      "parakeet-encoder", "parakeet-decoder", "parakeet-joiner", "parakeet-tokens",
    ]);
    expect(recognitionAssetIds("paraformer")).toEqual(["asr-cmvn", "asr-config", "asr-model", "asr-tokens"]);
    expect(asrAssetIds("parakeet", "enhanced")).toEqual([
      "vad-model", "parakeet-encoder", "parakeet-decoder", "parakeet-joiner", "parakeet-tokens",
    ]);
    expect(asrAssetIds("paraformer", "enhanced")).toEqual([
      "vad-model", "fbank-native", "asr-cmvn", "asr-config", "asr-model", "asr-tokens",
      "punc-config", "punc-model", "punc-tokens",
    ]);
    expect(asrAssetIds("paraformer", "base")).toEqual([
      "vad-model", "fbank-native", "asr-cmvn", "asr-config", "asr-model", "asr-tokens",
    ]);
  });

  it("still loads the shared fbank and diarization assets for recording", () => {
    expect(recordingAssetIds("apple", "enhanced")).toEqual([
      "vad-model", "fbank-native", "speaker-embedding-model", "hcluster-native",
    ]);
    expect(recordingAssetIds("apple", "base")).toEqual([
      "vad-model", "fbank-native", "speaker-embedding-model", "hcluster-native",
    ]);
    expect(recordingAssetIds("parakeet", "enhanced")).toEqual([
      "vad-model", "fbank-native", "speaker-embedding-model", "hcluster-native",
      "parakeet-encoder", "parakeet-decoder", "parakeet-joiner", "parakeet-tokens",
    ]);
    expect(recordingAssetIds("paraformer", "enhanced")).toEqual([
      "vad-model", "fbank-native", "speaker-embedding-model", "hcluster-native",
      "asr-cmvn", "asr-config", "asr-model", "asr-tokens", "punc-config", "punc-model", "punc-tokens",
    ]);
  });

  it("verifies the Apple Worker against its VAD model and trusts the OS-derived identity", async () => {
    const { config, vadModelPath } = await createAppleWorkerFixture();
    const identity = createAppleProcessingIdentity(
      { osVersion: "26.0", osBuild: "25A123", addonSha256: "a".repeat(64) }, "enhanced", "zh_CN");
    const assets = await loadWorkerAssets({
      ...config,
      processing: {
        identity,
        punctuationRoot: null,
        appleSpeechLocale: "zh_CN",
      },
    }, asrAssetIds("apple", "enhanced"));
    expect(assets.engineFingerprint).toBe(identity.engineFingerprint);
    expect(assets.paths["vad-model"]).toBe(vadModelPath);
    expect(Object.keys(assets.paths)).toEqual(["vad-model"]);
  });

  it("falls back to the manifest fingerprint for the pre-upgrade paraformer Worker", async () => {
    const { config } = await createAppleWorkerFixture();
    const assets = await loadWorkerAssets(config, asrAssetIds("apple", "enhanced"));
    expect(assets.engineFingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(assets.engineFingerprint).not.toBe("a".repeat(64));
    expect(assets.paths["vad-model"]).toBe(join(config.modelRoot, "models/vad/model.onnx"));
  });
});
