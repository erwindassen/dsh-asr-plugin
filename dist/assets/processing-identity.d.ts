import type { AssetManifest } from "./verify-assets.js";
import type { AppleProcessingRuntime, AsrEngine, ProcessingIdentity, ProcessingMode } from "./processing-identity-types.js";
export type { AsrEngine, ProcessingIdentity, ProcessingMode } from "./processing-identity-types.js";
export { ASR_ENGINES } from "./processing-identity-types.js";
export declare function createProcessingIdentity(manifest: AssetManifest, manifestFingerprint: string, mode: ProcessingMode, engine?: AsrEngine): ProcessingIdentity;
/**
 * Deterministic JSON with lexicographically sorted keys and no insignificant
 * whitespace. Used as the input to the Apple Speech engine fingerprint.
 */
export declare function canonicalJson(value: unknown): string;
/**
 * Apple Speech identity from verified runtime facts and the selected locale.
 * It has no manifest input: Apple models are OS-managed and the native addon
 * is pinned by the runtime descriptor.
 */
export declare function createAppleProcessingIdentity(runtime: AppleProcessingRuntime, mode: ProcessingMode, locale: string): ProcessingIdentity;
/**
 * Accepts identities recorded before the engine field existed; those rows were
 * always produced by the Paraformer family.
 */
export declare function parseProcessingIdentity(value: unknown): ProcessingIdentity;
