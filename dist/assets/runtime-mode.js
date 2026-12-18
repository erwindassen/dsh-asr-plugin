import { lstat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { isQualifiedAppleSpeechLocale } from "../apple-speech/qualified-locales.js";
import { bundledRecognitionPack, needsPunctuationPack, selfPunctuating, usesManifestAssets, } from "./engine-capabilities.js";
import { isParakeetAsset, isPunctuationAsset, isSharedAsset, modelPackFingerprint } from "./model-pack.js";
import { createAppleProcessingIdentity, createProcessingIdentity } from "./processing-identity.js";
import { RuntimeAssetsError } from "./runtime-assets-error.js";
import { currentRuntime, verifyAssetAtRoot } from "./runtime-asset-verifier.js";
import { AssetVerificationError, fingerprintAssetManifest, readAssetManifest } from "./verify-assets.js";
import { installationState } from "./runtime-assets-installation.js";
import { modelSetFingerprint } from "./model-pack.js";
/**
 * Whether a manifest asset participates in the selected engine's run.
 * Parakeet needs its transducer files plus the shared acoustic assets and the
 * native feature/cluster addons; it never touches Paraformer or punctuation
 * weights. Apple Speech has no manifest recognition pack and never verifies
 * manifest assets here.
 */
function usesAsset(asset, mode, engine) {
    if (!usesManifestAssets(engine))
        return false;
    if (asset.kind === "native")
        return true;
    const pack = bundledRecognitionPack(engine);
    if (pack === "parakeet")
        return isParakeetAsset(asset) || isSharedAsset(asset);
    return !isParakeetAsset(asset) &&
        (!isPunctuationAsset(asset) || needsPunctuationPack(mode, engine));
}
/**
 * Computes the runtime paths Apple Speech needs (manifest fingerprint, base
 * VAD pack location, packaged native root). Unlike the manifest-pack engines
 * it does not verify model packs or read a model root.
 */
export async function appleRuntimeLayout(input) {
    const packagedNativeRoot = join(resolve(input.packageRoot), "dist");
    const manifestPath = join(resolve(input.packageRoot), "dist", "assets", "manifest.json");
    const [manifest, engineFingerprint] = await Promise.all([
        readAssetManifest(manifestPath),
        fingerprintAssetManifest(manifestPath),
    ]);
    const modelStoreRoot = join(resolve(input.dataRoot), "assets");
    const modelSet = modelSetFingerprint(manifest);
    return {
        engineFingerprint,
        manifest,
        manifestPath,
        modelRoot: join(modelStoreRoot, modelSet),
        modelSetFingerprint: modelSet,
        modelStoreRoot,
        packagedNativeRoot,
    };
}
/**
 * Resolves Apple Speech runtime assets from a verified probe result. Throws
 * (never falls back to a manifest-pack engine) when the runtime is unavailable
 * or the locale is not qualified.
 */
export async function resolveAppleRuntimeAssets(input) {
    const layout = await appleRuntimeLayout(input);
    const identity = await resolveProcessingAssets(layout, input.mode, "apple", undefined, { runtime: input.runtime, locale: input.locale });
    if (identity.processing === undefined) {
        throw new RuntimeAssetsError("MODEL_NOT_READY", "Apple Speech processing identity is unavailable");
    }
    return {
        engineFingerprint: identity.engineFingerprint,
        manifestPath: layout.manifestPath,
        modelRoot: identity.modelRoot,
        modelSetFingerprint: layout.modelSetFingerprint,
        packagedNativeRoot: layout.packagedNativeRoot,
        processing: identity.processing,
    };
}
export async function selectedModelRoot(layout, modelStoreRoot, pack) {
    const root = join(modelStoreRoot, modelPackFingerprint(layout.manifest, pack));
    try {
        await lstat(root);
        return root;
    }
    catch (error) {
        if (error instanceof Error && "code" in error && error.code === "ENOENT")
            return layout.modelRoot;
        throw error;
    }
}
export async function resolveProcessingAssets(layout, mode, engine = "paraformer", signal, apple) {
    if (engine === "apple") {
        const runtime = apple?.runtime;
        if (runtime === undefined || !runtime.available || runtime.osVersion === null ||
            runtime.osBuild === null || runtime.addonSha256 === null) {
            throw new RuntimeAssetsError("MODEL_NOT_READY", "Apple Speech runtime is unavailable");
        }
        if (!isQualifiedAppleSpeechLocale(apple?.locale)) {
            throw new RuntimeAssetsError("MODEL_NOT_READY", "Apple Speech locale is not qualified");
        }
        const identity = createAppleProcessingIdentity({
            osVersion: runtime.osVersion,
            osBuild: runtime.osBuild,
            addonSha256: runtime.addonSha256,
        }, mode, apple.locale);
        return { engineFingerprint: identity.engineFingerprint,
            modelRoot: await selectedModelRoot(layout, layout.modelStoreRoot, "base"),
            processing: Object.freeze({ identity, punctuationRoot: null, appleSpeechLocale: apple.locale }) };
    }
    const identity = createProcessingIdentity(layout.manifest, layout.engineFingerprint, mode, engine);
    const pack = bundledRecognitionPack(engine);
    if (pack === null)
        throw new TypeError("Invalid ASR engine");
    const modelRoot = await selectedModelRoot(layout, layout.modelStoreRoot, pack);
    const punctuationRoot = needsPunctuationPack(mode, engine)
        ? await selectedModelRoot(layout, layout.modelStoreRoot, "punctuation") : null;
    const runtime = currentRuntime();
    try {
        for (const asset of layout.manifest.assets) {
            if (!usesAsset(asset, mode, engine))
                continue;
            const root = asset.kind === "native" ? layout.packagedNativeRoot
                : isPunctuationAsset(asset) ? punctuationRoot : modelRoot;
            await verifyAssetAtRoot(root, asset, runtime, signal);
        }
    }
    catch (error) {
        if (!(error instanceof AssetVerificationError))
            throw error;
        throw new RuntimeAssetsError("MODEL_NOT_READY", "Selected assets are unavailable; run dsh-asr-assets doctor and restage the affected pack", error.assetId);
    }
    return { engineFingerprint: identity.engineFingerprint, modelRoot,
        processing: Object.freeze({ identity, punctuationRoot }) };
}
export async function configuredProcessingMode(layout, engine = "paraformer", signal) {
    // Parakeet casing and punctuation come from the model, so it always runs the
    // punctuated (enhanced) block path without a punctuation pack. Apple Speech
    // is self-punctuating too, so it uses the same enhanced block path.
    if (selfPunctuating(engine))
        return "enhanced";
    const assets = layout.manifest.assets.filter(isPunctuationAsset);
    if (assets.length === 0)
        return await installationState(layout, signal) === "ready" ? "enhanced" : "base";
    const root = await selectedModelRoot(layout, layout.modelStoreRoot, "punctuation");
    if (root !== layout.modelRoot)
        return "enhanced";
    for (const asset of assets) {
        try {
            await lstat(join(root, asset.relativePath));
            return "enhanced";
        }
        catch (error) {
            if (!(error instanceof Error && "code" in error && error.code === "ENOENT"))
                throw error;
        }
    }
    return "base";
}
//# sourceMappingURL=runtime-mode.js.map