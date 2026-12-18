import { describe, expect, it } from "vitest";

import { createAppleProcessingIdentity, createProcessingIdentity } from "../../src/assets/processing-identity.js";
import type { AsrEngine, ProcessingMode } from "../../src/assets/processing-identity.js";
import type { AssetManifest, AssetRecord } from "../../src/assets/verify-assets.js";
import { parseProcessingLaunch } from "../../src/worker/processing-launch.js";

const SHA = "a".repeat(64);

function asset(id: string, kind: AssetRecord["kind"], relativePath: string): AssetRecord {
  return { byteLength: 1, id, kind, relativePath, sha256: SHA };
}

const manifest: AssetManifest = {
  assets: [
    asset("vad-model", "model", "models/vad/model.onnx"),
    asset("speaker-embedding-model", "model", "models/speaker/embedding.onnx"),
    asset("asr-model", "model", "models/asr/model_quant.onnx"),
    asset("punc-model", "model", "models/punc/model.onnx"),
    asset("parakeet-encoder", "model", "models/parakeet/encoder.int8.onnx"),
    asset("parakeet-tokens", "tokens", "models/parakeet/tokens.txt"),
    asset("fbank-native", "native", "native/darwin-arm64/fbank.node"),
  ],
} as AssetManifest;

function launch(mode: ProcessingMode, engine: AsrEngine, punctuationRoot: unknown): string {
  return JSON.stringify({
    identity: createProcessingIdentity(manifest, "b".repeat(64), mode, engine),
    punctuationRoot,
  });
}

function rejectionReason(input: string): unknown {
  try {
    parseProcessingLaunch(input);
  } catch (error) {
    return error;
  }
  throw new Error("expected the processing launch to be rejected");
}

describe("Worker processing launch", () => {
  it("accepts a self-punctuating engine without a punctuation root", () => {
    const parsed = parseProcessingLaunch(launch("enhanced", "parakeet", null));
    expect(parsed.identity.engine).toBe("parakeet");
    expect(parsed.identity.mode).toBe("enhanced");
    expect(parsed.identity.punctuationModelFingerprint).toBeNull();
    expect(parsed.punctuationRoot).toBeNull();
  });

  it("accepts a punctuated engine with its punctuation root", () => {
    const parsed = parseProcessingLaunch(launch("enhanced", "paraformer", "/data/assets/punctuation"));
    expect(parsed.identity.engine).toBe("paraformer");
    expect(parsed.punctuationRoot).toBe("/data/assets/punctuation");
  });

  it("accepts base mode without a punctuation root", () => {
    expect(parseProcessingLaunch(launch("base", "paraformer", null)).punctuationRoot).toBeNull();
  });

  it.each([
    ["a punctuated engine without a punctuation root", launch("enhanced", "paraformer", null)],
    ["a self-punctuating engine with a punctuation root", launch("enhanced", "parakeet", "/data/punc")],
    ["base mode with a punctuation root", launch("base", "paraformer", "/data/punc")],
    ["a relative punctuation root", launch("enhanced", "paraformer", "data/punc")],
    ["an oversized punctuation root", launch("enhanced", "paraformer", `/${"x".repeat(4_096)}`)],
    ["malformed JSON", "{"],
  ])("rejects %s", (_label, input) => {
    expect(rejectionReason(input)).toMatchObject({
      code: "INVALID_REQUEST",
      message: "Worker processing launch is invalid",
    });
  });
});

function appleLaunch(locale: unknown, punctuationRoot: unknown = null): string {
  const identity = createAppleProcessingIdentity(
    { osVersion: "26.0", osBuild: "25A123", addonSha256: "a".repeat(64) }, "enhanced", "zh_CN");
  return JSON.stringify({
    identity,
    punctuationRoot,
    ...(locale === undefined ? {} : { appleSpeechLocale: locale }),
  });
}

describe("Worker processing launch for Apple Speech", () => {
  it("carries the verified locale the host resolved for the Apple recognizer", () => {
    const parsed = parseProcessingLaunch(appleLaunch("en_US"));
    expect(parsed.identity.engine).toBe("apple");
    expect(parsed.punctuationRoot).toBeNull();
    expect(parsed.appleSpeechLocale).toBe("en_US");
  });

  it("does not attach the Apple locale to other engines", () => {
    const parsed = parseProcessingLaunch(launch("enhanced", "parakeet", null));
    expect(parsed).not.toHaveProperty("appleSpeechLocale");
    expect(parsed.identity.engine).toBe("parakeet");
  });

  it.each([
    ["a missing locale", (() => {
      const input = JSON.parse(appleLaunch("zh_CN")) as Record<string, unknown>;
      delete input.appleSpeechLocale;
      return JSON.stringify(input);
    })()],
    ["an empty locale", appleLaunch("")],
    ["a non-string locale", appleLaunch(42)],
    ["an oversized locale", appleLaunch("x".repeat(65))],
  ])("rejects %s for the Apple engine", (_label, input) => {
    expect(rejectionReason(input)).toMatchObject({
      code: "INVALID_REQUEST",
      message: "Worker processing launch is invalid",
    });
  });

  it("rejects an Apple locale supplied for a non-Apple engine", () => {
    const input = JSON.parse(launch("enhanced", "parakeet", null)) as Record<string, unknown>;
    input.appleSpeechLocale = "zh_CN";
    expect(rejectionReason(JSON.stringify(input))).toMatchObject({
      code: "INVALID_REQUEST",
      message: "Worker processing launch is invalid",
    });
  });
});
