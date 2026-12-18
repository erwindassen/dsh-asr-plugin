import { createHash } from "node:crypto";
import {
  bundledRecognitionPack,
  needsPunctuationPack,
  selfPunctuating,
} from "./engine-capabilities.js";
import { modelPackFingerprint, modelSetFingerprint } from "./model-pack.js";
import type { AssetManifest } from "./verify-assets.js";

import { ASR_ENGINES } from "./processing-identity-types.js";
import type {
  AppleProcessingRuntime,
  AsrEngine,
  ProcessingIdentity,
  ProcessingMode,
} from "./processing-identity-types.js";
export type { AsrEngine, ProcessingIdentity, ProcessingMode } from "./processing-identity-types.js";
export { ASR_ENGINES } from "./processing-identity-types.js";

const HASH_PATTERN = /^[0-9a-f]{64}$/u;

function isEngine(value: unknown): value is AsrEngine {
  return typeof value === "string" && (ASR_ENGINES as readonly string[]).includes(value);
}

export function createProcessingIdentity(
  manifest: AssetManifest,
  manifestFingerprint: string,
  mode: ProcessingMode,
  engine: AsrEngine = "paraformer",
): ProcessingIdentity {
  if (mode !== "base" && mode !== "enhanced") throw new TypeError("Invalid processing mode");
  if (!isEngine(engine)) throw new TypeError("Invalid ASR engine");
  if (engine === "apple") {
    throw new TypeError("Apple Speech identity requires createAppleProcessingIdentity");
  }
  const recognitionPack = bundledRecognitionPack(engine);
  if (recognitionPack === null) throw new TypeError("Invalid ASR engine");
  const fields = {
    mode,
    engine,
    baseModelFingerprint: modelPackFingerprint(manifest, recognitionPack),
    punctuationModelFingerprint: needsPunctuationPack(mode, engine)
      ? modelPackFingerprint(manifest, "punctuation") : null,
    compatibilityFingerprint: modelSetFingerprint(manifest),
  };
  const engineFingerprint = createHash("sha256")
    .update(JSON.stringify({ manifestFingerprint, ...fields })).digest("hex");
  return Object.freeze({ ...fields, engineFingerprint });
}

/**
 * Deterministic JSON with lexicographically sorted keys and no insignificant
 * whitespace. Used as the input to the Apple Speech engine fingerprint.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value) ?? "null";
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const members = Object.keys(record).sort()
    .filter((key) => record[key] !== undefined)
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`);
  return `{${members.join(",")}}`;
}

function sha256(input: string): string {
  return createHash("sha256").update(input).digest("hex");
}

/**
 * Apple Speech identity from verified runtime facts and the selected locale.
 * It has no manifest input: Apple models are OS-managed and the native addon
 * is pinned by the runtime descriptor.
 */
export function createAppleProcessingIdentity(
  runtime: AppleProcessingRuntime,
  mode: ProcessingMode,
  locale: string,
): ProcessingIdentity {
  if (mode !== "base" && mode !== "enhanced") throw new TypeError("Invalid processing mode");
  if (typeof locale !== "string" || locale.length === 0) throw new TypeError("Invalid Apple Speech locale");
  if (typeof runtime.osVersion !== "string" || runtime.osVersion.length === 0 ||
    typeof runtime.osBuild !== "string" || runtime.osBuild.length === 0 ||
    typeof runtime.addonSha256 !== "string" || !HASH_PATTERN.test(runtime.addonSha256)) {
    throw new TypeError("Invalid Apple Speech runtime facts");
  }
  const fields = {
    mode,
    engine: "apple" as const,
    baseModelFingerprint: sha256(`apple-speech-model-v1\0${locale}`),
    punctuationModelFingerprint: null,
    compatibilityFingerprint: sha256(`apple-speech-compat-v1\0${runtime.osVersion}\0${runtime.osBuild}`),
  };
  const engineFingerprint = sha256(`apple-speech-engine-v1\0${canonicalJson({
    mode,
    locale,
    osVersion: runtime.osVersion,
    osBuild: runtime.osBuild,
    addonSha256: runtime.addonSha256,
  })}`);
  return Object.freeze({ ...fields, engineFingerprint });
}

/**
 * Accepts identities recorded before the engine field existed; those rows were
 * always produced by the Paraformer family.
 */
export function parseProcessingIdentity(value: unknown): ProcessingIdentity {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new TypeError("Invalid processing identity");
  }
  const fields = value as Record<string, unknown>;
  const legacyKeys = ["mode", "baseModelFingerprint", "punctuationModelFingerprint",
    "compatibilityFingerprint", "engineFingerprint"];
  const keys = ["mode", "engine", "baseModelFingerprint", "punctuationModelFingerprint",
    "compatibilityFingerprint", "engineFingerprint"];
  const legacy = fields.engine === undefined &&
    Object.keys(fields).length === legacyKeys.length &&
    legacyKeys.every((key) => Object.hasOwn(fields, key));
  if (!legacy && (Object.keys(fields).length !== keys.length ||
    keys.some((key) => !Object.hasOwn(fields, key)))) {
    throw new TypeError("Invalid processing identity");
  }
  const hash = (input: unknown) => typeof input === "string" && HASH_PATTERN.test(input);
  const engine = legacy ? "paraformer" : fields.engine;
  const mode = fields.mode;
  if (!isEngine(engine) || (mode !== "base" && mode !== "enhanced") ||
    !hash(fields.baseModelFingerprint) || !hash(fields.compatibilityFingerprint) ||
    !hash(fields.engineFingerprint) ||
    (mode === "base" || selfPunctuating(engine)
      ? fields.punctuationModelFingerprint !== null
      : !hash(fields.punctuationModelFingerprint))) {
    throw new TypeError("Invalid processing identity");
  }
  return Object.freeze({
    mode,
    engine,
    baseModelFingerprint: fields.baseModelFingerprint as string,
    punctuationModelFingerprint: fields.punctuationModelFingerprint as string | null,
    compatibilityFingerprint: fields.compatibilityFingerprint as string,
    engineFingerprint: fields.engineFingerprint as string,
  });
}
