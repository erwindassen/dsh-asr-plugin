import { bundledRecognitionPack, needsPunctuationPack, usesManifestAssets, } from "../assets/engine-capabilities.js";
import { createFunAsrRuntimeFactory } from "./funasr/factory.js";
import { loadParakeetRecognizer } from "./parakeet/recognizer.js";
import { loadAppleRecognizer } from "./apple/recognizer.js";
import { WorkerRuntimeError } from "../worker/worker-errors.js";
/**
 * Recognizer weights are family-specific; the shared acoustic assets (VAD,
 * speaker embedding) are language agnostic and belong to no engine.
 */
export function recognitionAssetIds(engine) {
    switch (bundledRecognitionPack(engine)) {
        case "parakeet":
            return ["parakeet-encoder", "parakeet-decoder", "parakeet-joiner", "parakeet-tokens"];
        case "base":
            return ["asr-cmvn", "asr-config", "asr-model", "asr-tokens"];
        case null:
            // Apple Speech models are OS-managed and appear in no asset manifest.
            return [];
    }
}
/**
 * Self-punctuating engines never load the punctuation pack.
 */
export function punctuationAssetIds(mode, engine) {
    return needsPunctuationPack(mode, engine) ? ["punc-config", "punc-model", "punc-tokens"] : [];
}
/**
 * Loads the recognizer of the selected family once per Worker. The returned
 * punctuator loader is undefined for self-punctuating engines.
 */
export async function loadRecognitionEngine(engine, paths) {
    if (!usesManifestAssets(engine)) {
        // Apple Speech: OS-managed models, pinned native addon, no manifest pack.
        return {
            engine,
            recognizer: await loadAppleRecognizer({
                addonPath: paths.appleAddonPath ?? "",
                locale: paths.appleSpeechLocale ?? "",
            }),
            loadPunctuator: undefined,
            loadRecognizerSession: undefined,
        };
    }
    if (bundledRecognitionPack(engine) === "parakeet") {
        const load = () => loadParakeetRecognizer({
            paths: {
                decoderPath: paths.parakeetDecoderPath,
                encoderPath: paths.parakeetEncoderPath,
                joinerPath: paths.parakeetJoinerPath,
                tokensPath: paths.parakeetTokensPath,
            },
        });
        return { engine, recognizer: await load(), loadPunctuator: undefined, loadRecognizerSession: load };
    }
    const factory = createFunAsrRuntimeFactory({
        asrCmvnPath: paths.asrCmvnPath,
        asrConfigPath: paths.asrConfigPath,
        asrModelPath: paths.asrModelPath,
        asrTokensPath: paths.asrTokensPath,
        fbankPath: paths.fbankPath,
        punctuationConfigPath: paths.punctuationConfigPath,
        punctuationModelPath: paths.punctuationModelPath,
        punctuationTokensPath: paths.punctuationTokensPath,
    });
    const load = factory.loadPunctuator;
    return {
        engine,
        recognizer: await factory.loadRecognizer(),
        loadPunctuator: load === undefined ? undefined : () => load(),
        loadRecognizerSession: undefined,
    };
}
export function requireEnginePath(paths, id) {
    const path = paths[id];
    if (path === undefined) {
        throw new WorkerRuntimeError("ASSET_MISMATCH", "Required Worker asset is missing");
    }
    return path;
}
//# sourceMappingURL=recognition.js.map