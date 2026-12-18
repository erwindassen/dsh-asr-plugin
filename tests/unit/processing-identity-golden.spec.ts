import { expect, it } from "vitest";

import { createProcessingIdentity, parseProcessingIdentity } from "../../src/assets/processing-identity.js";
import type { ProcessingIdentity } from "../../src/assets/processing-identity.js";
import type { AssetManifest, AssetRecord } from "../../src/assets/verify-assets.js";

/**
 * Frozen from the unmodified Paraformer/Parakeet implementation (commit
 * 561f095) before Apple Speech support landed. These values are persisted in
 * meeting rows and cache keys, so any change here orphans existing users'
 * model packs, drafts and transcripts. Never update these expectations to make
 * a failing change pass.
 */
const SHA = (character: string) => character.repeat(64);
function asset(
  id: string,
  kind: AssetRecord["kind"],
  relativePath: string,
  sha: string,
  byteLength = 100,
): AssetRecord {
  return { byteLength, id, kind, relativePath, sha256: sha };
}

const goldenManifest: AssetManifest = {
  assets: [
    asset("vad-model", "model", "models/vad/model.onnx", SHA("1")),
    asset("speaker-embedding-model", "model", "models/speaker/embedding.onnx", SHA("2")),
    asset("asr-cmvn", "model", "models/asr/cmvn.bin", SHA("3")),
    asset("asr-config", "config", "models/asr/config.yaml", SHA("4")),
    asset("asr-model", "model", "models/asr/model_quant.onnx", SHA("5")),
    asset("asr-tokens", "tokens", "models/asr/tokens.json", SHA("6")),
    asset("punc-config", "config", "models/punc/config.yaml", SHA("7")),
    asset("punc-model", "model", "models/punc/model.onnx", SHA("8")),
    asset("punc-tokens", "tokens", "models/punc/tokens.json", SHA("9")),
    asset("parakeet-encoder", "model", "models/parakeet/encoder.int8.onnx", SHA("a")),
    asset("parakeet-decoder", "model", "models/parakeet/decoder.int8.onnx", SHA("b")),
    asset("parakeet-joiner", "model", "models/parakeet/joiner.int8.onnx", SHA("c")),
    asset("parakeet-tokens", "tokens", "models/parakeet/tokens.txt", SHA("d")),
    asset("fbank-native", "native", "native/darwin-arm64/fbank.node", SHA("e")),
  ],
} as AssetManifest;

const goldenManifestFingerprint = SHA("f");

const golden: Readonly<Record<string, ProcessingIdentity>> = {
  "paraformer-base": {
    mode: "base",
    engine: "paraformer",
    baseModelFingerprint: "70cb69d4103e0bfd2148a5028b49c3fd389a8b5195657b9fdf3816b7db1bdb01",
    punctuationModelFingerprint: null,
    compatibilityFingerprint: "777c9bfab62066f9f16dee4bc19cd4500bf74e731a74693e3ccc546c22b08d38",
    engineFingerprint: "a317d35f63f98a35058810282facfc75fa6c1413634534dd88726a0fc14e8a3f",
  },
  "paraformer-enhanced": {
    mode: "enhanced",
    engine: "paraformer",
    baseModelFingerprint: "70cb69d4103e0bfd2148a5028b49c3fd389a8b5195657b9fdf3816b7db1bdb01",
    punctuationModelFingerprint: "b7a836bb77de65b9caf21f0593688b068289f9b6791f3b836c6673f16787dd87",
    compatibilityFingerprint: "777c9bfab62066f9f16dee4bc19cd4500bf74e731a74693e3ccc546c22b08d38",
    engineFingerprint: "5c6c17d9c4091ac96874215ff6cfeb1f6bfa4c1ea87f3976d4d4aeab2bcfb8b2",
  },
  "parakeet-base": {
    mode: "base",
    engine: "parakeet",
    baseModelFingerprint: "ac0965cd7fe77ded2c7cb005a72a5dbdd367782d6057ae184da46b20910c8dd4",
    punctuationModelFingerprint: null,
    compatibilityFingerprint: "777c9bfab62066f9f16dee4bc19cd4500bf74e731a74693e3ccc546c22b08d38",
    engineFingerprint: "b788c9d9c4a13cb957a8b901794c6c36db3fc2c97341368f44a9d476b7149529",
  },
  "parakeet-enhanced": {
    mode: "enhanced",
    engine: "parakeet",
    baseModelFingerprint: "ac0965cd7fe77ded2c7cb005a72a5dbdd367782d6057ae184da46b20910c8dd4",
    punctuationModelFingerprint: null,
    compatibilityFingerprint: "777c9bfab62066f9f16dee4bc19cd4500bf74e731a74693e3ccc546c22b08d38",
    engineFingerprint: "f2c4a0bf1824b794246ad31487379088b19ccbc4defbd391cc5e100595ba31fa",
  },
};

for (const [name, expected] of Object.entries(golden)) {
  it(`keeps the frozen ${name} processing identity byte-identical`, () => {
    const engine = name.startsWith("parakeet") ? "parakeet" : "paraformer";
    const mode = name.endsWith("enhanced") ? "enhanced" : "base";
    const identity = createProcessingIdentity(goldenManifest, goldenManifestFingerprint, mode, engine);
    expect(identity).toEqual(expected);
    expect(parseProcessingIdentity(identity)).toEqual(expected);
  });
}

it("keeps the frozen default engine identity when the engine argument is omitted", () => {
  const identity = createProcessingIdentity(goldenManifest, goldenManifestFingerprint, "base");
  expect(identity).toEqual(golden["paraformer-base"]);
});

it("parses the legacy five-key row shape as the frozen Paraformer identity without its engine field", () => {
  const legacy = {
    mode: "enhanced",
    baseModelFingerprint: golden["paraformer-enhanced"]!.baseModelFingerprint,
    punctuationModelFingerprint: golden["paraformer-enhanced"]!.punctuationModelFingerprint,
    compatibilityFingerprint: golden["paraformer-enhanced"]!.compatibilityFingerprint,
    engineFingerprint: golden["paraformer-enhanced"]!.engineFingerprint,
  };
  expect(parseProcessingIdentity(legacy)).toEqual(golden["paraformer-enhanced"]);
});
