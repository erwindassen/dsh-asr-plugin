import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  canonicalJson,
  createAppleProcessingIdentity,
  createProcessingIdentity,
  parseProcessingIdentity,
} from "../../src/assets/processing-identity.js";
import type { AppleProcessingRuntime } from "../../src/assets/processing-identity-types.js";

const sha256 = (input: string | Buffer) => createHash("sha256").update(input).digest("hex");
const RUNTIME: AppleProcessingRuntime = {
  osVersion: "26.0",
  osBuild: "25A123",
  addonSha256: "a".repeat(64),
};

describe("createAppleProcessingIdentity", () => {
  it("uses the domain-separated SHA-256 formulas from the design", () => {
    const identity = createAppleProcessingIdentity(RUNTIME, "enhanced", "en_US");
    expect(identity).toEqual({
      mode: "enhanced",
      engine: "apple",
      baseModelFingerprint: sha256("apple-speech-model-v1\0en_US"),
      punctuationModelFingerprint: null,
      compatibilityFingerprint: sha256("apple-speech-compat-v1\0" + "26.0\0" + "25A123"),
      engineFingerprint: sha256("apple-speech-engine-v1\0" +
        `{"addonSha256":"${RUNTIME.addonSha256}","locale":"en_US","mode":"enhanced","osBuild":"25A123","osVersion":"26.0"}`),
    });
    expect(identity.engine).toBe("apple");
    expect(identity.punctuationModelFingerprint).toBeNull();
    expect(Object.isFrozen(identity)).toBe(true);
  });

  it("canonical JSON sorts keys recursively, keeps array order and emits no whitespace", () => {
    expect(canonicalJson({ b: 1, a: [2, { d: 3, c: 4 }] })).toBe('{"a":[2,{"c":4,"d":3}],"b":1}');
    expect(canonicalJson({ z: " " })).toBe('{"z":" "}');
  });

  it("pins the en_US enhanced vector computed independently", () => {
    const identity = createAppleProcessingIdentity(RUNTIME, "enhanced", "en_US");
    expect(identity.baseModelFingerprint).toBe("93feca4d71bdf3e3bcd9906737b7ae53498533e8974fe90717650c7a7675f20a");
    expect(identity.compatibilityFingerprint).toBe("6f3fd6143cd979a096816b0add7b86395e28af4c5ab5be92bce35705d3498abe");
    expect(identity.engineFingerprint).toBe("d5c353d695c4526eca1bc02d5455a20f55a5ec7169bc6cb8ad9d4abeaf1db892");
  });

  it("changes the engine fingerprint when mode, locale, osVersion, osBuild or addonSha256 change", () => {
    const base = createAppleProcessingIdentity(RUNTIME, "enhanced", "en_US").engineFingerprint;
    const variants = [
      createAppleProcessingIdentity(RUNTIME, "base", "en_US"),
      createAppleProcessingIdentity(RUNTIME, "enhanced", "zh_CN"),
      createAppleProcessingIdentity({ ...RUNTIME, osVersion: "26.1" }, "enhanced", "en_US"),
      createAppleProcessingIdentity({ ...RUNTIME, osBuild: "25A124" }, "enhanced", "en_US"),
      createAppleProcessingIdentity({ ...RUNTIME, addonSha256: "b".repeat(64) }, "enhanced", "en_US"),
    ].map((identity) => identity.engineFingerprint);
    expect(new Set([base, ...variants]).size).toBe(6);
  });

  it("derives locale into the model fingerprint and OS into compatibility only", () => {
    const en = createAppleProcessingIdentity(RUNTIME, "enhanced", "en_US");
    const zh = createAppleProcessingIdentity(RUNTIME, "enhanced", "zh_CN");
    expect(en.baseModelFingerprint).not.toBe(zh.baseModelFingerprint);
    expect(en.compatibilityFingerprint).toBe(zh.compatibilityFingerprint);
    const newer = createAppleProcessingIdentity({ ...RUNTIME, osVersion: "26.1", osBuild: "25B1" }, "enhanced", "en_US");
    expect(newer.baseModelFingerprint).toBe(en.baseModelFingerprint);
    expect(newer.compatibilityFingerprint).not.toBe(en.compatibilityFingerprint);
    const addon = createAppleProcessingIdentity({ ...RUNTIME, addonSha256: "b".repeat(64) }, "enhanced", "en_US");
    expect(addon.baseModelFingerprint).toBe(en.baseModelFingerprint);
    expect(addon.compatibilityFingerprint).toBe(en.compatibilityFingerprint);
    expect(addon.engineFingerprint).not.toBe(en.engineFingerprint);
  });

  it("rejects invalid inputs instead of producing a partial identity", () => {
    expect(() => createAppleProcessingIdentity(RUNTIME, "turbo" as never, "en_US")).toThrow(TypeError);
    expect(() => createAppleProcessingIdentity(RUNTIME, "enhanced", "")).toThrow(TypeError);
    expect(() => createAppleProcessingIdentity({ ...RUNTIME, osVersion: "" }, "enhanced", "en_US")).toThrow(TypeError);
    expect(() => createAppleProcessingIdentity({ ...RUNTIME, osBuild: "" }, "enhanced", "en_US")).toThrow(TypeError);
    expect(() => createAppleProcessingIdentity({ ...RUNTIME, addonSha256: "not-a-hash" }, "enhanced", "en_US"))
      .toThrow(TypeError);
  });

  it("keeps manifest-based creation closed for Apple", () => {
    expect(() => createProcessingIdentity({ schemaVersion: 2, algorithmRevision: "r", assets: [] }, "f".repeat(64),
      "enhanced", "apple")).toThrow(TypeError);
  });
});

describe("parseProcessingIdentity for Apple", () => {
  it("round trips an Apple identity", () => {
    const identity = createAppleProcessingIdentity(RUNTIME, "enhanced", "zh_CN");
    expect(parseProcessingIdentity(JSON.parse(JSON.stringify(identity)))).toEqual(identity);
  });

  it("rejects an Apple identity with a punctuation hash", () => {
    const identity = createAppleProcessingIdentity(RUNTIME, "enhanced", "en_US");
    expect(() => parseProcessingIdentity({ ...identity, punctuationModelFingerprint: "b".repeat(64) }))
      .toThrow(TypeError);
  });

  it("rejects missing or malformed hashes for Apple", () => {
    const identity = createAppleProcessingIdentity(RUNTIME, "enhanced", "en_US");
    expect(() => parseProcessingIdentity({ ...identity, baseModelFingerprint: "x" })).toThrow(TypeError);
    expect(() => parseProcessingIdentity({ ...identity, compatibilityFingerprint: undefined })).toThrow(TypeError);
    expect(() => parseProcessingIdentity({ ...identity, engine: "whisper" })).toThrow(TypeError);
  });
});
