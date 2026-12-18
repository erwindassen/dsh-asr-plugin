import type { AppleSpeechProbeResult } from "../apple-speech/runtime-descriptor.js";
import type { AsrEngine, ProcessingIdentity, ProcessingMode } from "./processing-identity.js";
import type { DoctorRuntimeLayout } from "./runtime-assets-doctor.js";
import type { AssetManifest } from "./verify-assets.js";
import type { ModelPackKind } from "./model-pack.js";
/** Verified runtime facts and selected locale needed to resolve Apple assets. */
export interface AppleProcessingResolution {
    readonly runtime: AppleSpeechProbeResult;
    readonly locale: string;
}
export interface AppleRuntimeAssetsInput {
    readonly dataRoot: string;
    readonly packageRoot: string;
}
export interface AppleRuntimeLayout {
    readonly engineFingerprint: string;
    readonly manifest: AssetManifest;
    readonly manifestPath: string;
    readonly modelRoot: string;
    readonly modelSetFingerprint: string;
    readonly modelStoreRoot: string;
    readonly packagedNativeRoot: string;
}
export interface ResolvedAppleRuntimeAssets extends Omit<AppleRuntimeLayout, "modelStoreRoot" | "manifest"> {
    readonly processing: {
        readonly identity: ProcessingIdentity;
        readonly punctuationRoot: null;
        readonly appleSpeechLocale: string;
    };
}
/**
 * Computes the runtime paths Apple Speech needs (manifest fingerprint, base
 * VAD pack location, packaged native root). Unlike the manifest-pack engines
 * it does not verify model packs or read a model root.
 */
export declare function appleRuntimeLayout(input: AppleRuntimeAssetsInput): Promise<AppleRuntimeLayout>;
/**
 * Resolves Apple Speech runtime assets from a verified probe result. Throws
 * (never falls back to a manifest-pack engine) when the runtime is unavailable
 * or the locale is not qualified.
 */
export declare function resolveAppleRuntimeAssets(input: AppleRuntimeAssetsInput & {
    readonly mode: ProcessingMode;
    readonly locale: string;
    readonly runtime: AppleSpeechProbeResult;
}): Promise<ResolvedAppleRuntimeAssets>;
export declare function selectedModelRoot(layout: Pick<DoctorRuntimeLayout, "manifest" | "modelRoot">, modelStoreRoot: string, pack: ModelPackKind): Promise<string>;
export declare function resolveProcessingAssets(layout: DoctorRuntimeLayout & {
    modelStoreRoot: string;
}, mode: ProcessingMode, engine?: AsrEngine, signal?: AbortSignal, apple?: AppleProcessingResolution): Promise<{
    engineFingerprint: string;
    modelRoot: string;
    processing: Readonly<{
        identity: ProcessingIdentity;
        punctuationRoot: string | null;
    }>;
}>;
export declare function configuredProcessingMode(layout: Pick<DoctorRuntimeLayout, "modelRoot" | "manifest"> & {
    modelStoreRoot: string;
}, engine?: AsrEngine, signal?: AbortSignal): Promise<ProcessingMode>;
