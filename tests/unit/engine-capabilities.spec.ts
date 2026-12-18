import { describe, expect, it } from "vitest";
import {
  bundledRecognitionPack,
  engineCapabilities,
  isAsrEngine,
  needsPunctuationPack,
  needsSharedFbankForRecognition,
  selfPunctuating,
  sessionRecycler,
  usesManifestAssets,
} from "../../src/assets/engine-capabilities.js";
import { ASR_ENGINES } from "../../src/assets/processing-identity-types.js";

describe("engine capability table", () => {
  it("is the single source of truth for all three engines", () => {
    expect(ASR_ENGINES).toEqual(["paraformer", "parakeet", "apple"]);
    expect(engineCapabilities("paraformer")).toMatchObject({
      selfPunctuating: false,
      bundledRecognitionPack: "base",
      needsSharedFbankForRecognition: true,
      sessionRecycler: "none",
      assetSource: "manifest-pack",
    });
    expect(engineCapabilities("parakeet")).toMatchObject({
      selfPunctuating: true,
      bundledRecognitionPack: "parakeet",
      needsSharedFbankForRecognition: false,
      sessionRecycler: "parakeet",
      assetSource: "manifest-pack",
    });
    expect(engineCapabilities("apple")).toMatchObject({
      selfPunctuating: true,
      bundledRecognitionPack: null,
      needsSharedFbankForRecognition: false,
      sessionRecycler: "none",
      assetSource: "os-managed-pinned-native-inventory",
    });
  });

  it("answers each question from the table", () => {
    expect(selfPunctuating("paraformer")).toBe(false);
    expect(selfPunctuating("parakeet")).toBe(true);
    expect(selfPunctuating("apple")).toBe(true);
    expect(bundledRecognitionPack("paraformer")).toBe("base");
    expect(bundledRecognitionPack("parakeet")).toBe("parakeet");
    expect(bundledRecognitionPack("apple")).toBeNull();
    expect(needsSharedFbankForRecognition("paraformer")).toBe(true);
    expect(needsSharedFbankForRecognition("parakeet")).toBe(false);
    expect(needsSharedFbankForRecognition("apple")).toBe(false);
    expect(sessionRecycler("paraformer")).toBe("none");
    expect(sessionRecycler("parakeet")).toBe("parakeet");
    expect(sessionRecycler("apple")).toBe("none");
    expect(usesManifestAssets("paraformer")).toBe(true);
    expect(usesManifestAssets("parakeet")).toBe(true);
    expect(usesManifestAssets("apple")).toBe(false);
  });

  it("needs a punctuation pack only for enhanced Paraformer", () => {
    for (const engine of ASR_ENGINES) {
      expect(needsPunctuationPack("base", engine)).toBe(false);
    }
    expect(needsPunctuationPack("enhanced", "paraformer")).toBe(true);
    expect(needsPunctuationPack("enhanced", "parakeet")).toBe(false);
    expect(needsPunctuationPack("enhanced", "apple")).toBe(false);
  });

  it("fails closed for unknown engines", () => {
    expect(isAsrEngine("apple")).toBe(true);
    expect(isAsrEngine("whisper")).toBe(false);
    expect(isAsrEngine(undefined)).toBe(false);
    expect(isAsrEngine("toString")).toBe(false);
    expect(() => engineCapabilities("whisper" as never)).toThrow(TypeError);
  });

  it("does not expose a mutable table", () => {
    const capabilities = engineCapabilities("paraformer");
    expect(Object.isFrozen(capabilities)).toBe(true);
    expect(() => { (capabilities as { selfPunctuating: boolean }).selfPunctuating = true; }).toThrow();
    expect(selfPunctuating("paraformer")).toBe(false);
  });
});
