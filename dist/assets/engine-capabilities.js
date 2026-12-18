const ENGINE_CAPABILITIES = Object.freeze({
    paraformer: Object.freeze({
        selfPunctuating: false,
        bundledRecognitionPack: "base",
        needsSharedFbankForRecognition: true,
        needsPunctuationPack: (mode) => mode === "enhanced",
        sessionRecycler: "none",
        assetSource: "manifest-pack",
    }),
    parakeet: Object.freeze({
        selfPunctuating: true,
        bundledRecognitionPack: "parakeet",
        needsSharedFbankForRecognition: false,
        needsPunctuationPack: (_mode) => false,
        sessionRecycler: "parakeet",
        assetSource: "manifest-pack",
    }),
    apple: Object.freeze({
        selfPunctuating: true,
        bundledRecognitionPack: null,
        needsSharedFbankForRecognition: false,
        needsPunctuationPack: (_mode) => false,
        sessionRecycler: "none",
        assetSource: "os-managed-pinned-native-inventory",
    }),
});
export function isAsrEngine(value) {
    return typeof value === "string" && Object.hasOwn(ENGINE_CAPABILITIES, value);
}
/** Capability record for a known engine. Unknown engines fail closed. */
export function engineCapabilities(engine) {
    if (!isAsrEngine(engine))
        throw new TypeError(`Unsupported ASR engine: ${String(engine)}`);
    return ENGINE_CAPABILITIES[engine];
}
export function usesManifestAssets(engine) {
    return engineCapabilities(engine).assetSource === "manifest-pack";
}
export function selfPunctuating(engine) {
    return engineCapabilities(engine).selfPunctuating;
}
export function bundledRecognitionPack(engine) {
    return engineCapabilities(engine).bundledRecognitionPack;
}
export function needsSharedFbankForRecognition(engine) {
    return engineCapabilities(engine).needsSharedFbankForRecognition;
}
export function needsPunctuationPack(mode, engine) {
    return engineCapabilities(engine).needsPunctuationPack(mode);
}
export function sessionRecycler(engine) {
    return engineCapabilities(engine).sessionRecycler;
}
//# sourceMappingURL=engine-capabilities.js.map