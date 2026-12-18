import { createRequire } from "node:module";
import { join } from "node:path";
import { FunAsrError } from "../funasr/errors.js";
import { MAX_ASR_CHUNK_MS } from "../vad-regions.js";
import { appleChunkDraft } from "./text.js";
const require = createRequire(import.meta.url);
const SAMPLE_RATE = 16_000;
const FRAME_SAMPLES = 160;
const MAX_INPUT_SAMPLES = (MAX_ASR_CHUNK_MS * SAMPLE_RATE) / 1_000;
export const APPLE_SPEECH_ADDON_FILE = "apple-speech.node";
function appleErrorCode(error) {
    if (typeof error !== "object" || error === null || !("code" in error))
        return undefined;
    const code = error.code;
    return typeof code === "string" ? code : undefined;
}
/**
 * Translates the addon's `APPLE_SPEECH_*` failures into the Worker's existing
 * FunASR failure vocabulary so host error mapping and messages stay unchanged.
 */
function mapAppleError(error, phase) {
    if (error instanceof FunAsrError)
        return error;
    const code = appleErrorCode(error);
    const options = { cause: error };
    if (code === "APPLE_SPEECH_UNSUPPORTED_OS") {
        return new FunAsrError("MODEL_LOAD_FAILED", "Apple Speech is unavailable on this macOS version", options);
    }
    if (code === "APPLE_SPEECH_LOCALE_UNAVAILABLE") {
        return new FunAsrError("MODEL_LOAD_FAILED", "Apple Speech locale is unavailable", options);
    }
    if (code === "APPLE_SPEECH_TIMEOUT") {
        return new FunAsrError("MODEL_INFERENCE_FAILED", "Apple Speech recognition timed out", options);
    }
    if (phase === "load") {
        return new FunAsrError("MODEL_LOAD_FAILED", "Apple Speech recognizer failed to load", options);
    }
    if (phase === "close") {
        return new FunAsrError("MODEL_LOAD_FAILED", "Apple Speech recognizer failed to close", options);
    }
    return new FunAsrError("MODEL_INFERENCE_FAILED", "Apple Speech recognition failed", options);
}
/**
 * The pinned addon ships beside the other native addons at
 * `<packagedNativeRoot>/native/<platform>-<arch>/apple-speech.node`.
 */
export function appleSpeechAddonPath(packagedNativeRoot) {
    return join(packagedNativeRoot, "native", `${process.platform}-${process.arch}`, APPLE_SPEECH_ADDON_FILE);
}
function resolveAddon(config) {
    let loaded;
    if (config.addon !== undefined) {
        loaded = config.addon;
    }
    else {
        try {
            loaded = require(config.addonPath);
        }
        catch (error) {
            throw new FunAsrError("MODEL_LOAD_FAILED", "Apple Speech addon failed to load", { cause: error });
        }
    }
    if (typeof loaded !== "object" || loaded === null ||
        typeof loaded.Recognizer !== "function") {
        throw new FunAsrError("MODEL_LOAD_FAILED", "Apple Speech addon is incompatible");
    }
    return loaded;
}
function transcribeOptions(config) {
    const options = {};
    if (config.language !== undefined)
        options.language = config.language;
    if (config.timeoutMs !== undefined)
        options.timeoutMs = config.timeoutMs;
    return Object.keys(options).length === 0 ? undefined : options;
}
/**
 * Loads the native Apple Speech addon, opens one recognizer for `locale` and
 * returns the same `recognize(samples)` contract as the other ASR engines.
 * Each call owns the recognizer until `close()`.
 */
export async function loadAppleRecognizer(config) {
    if (typeof config.locale !== "string" || config.locale.length === 0) {
        throw new FunAsrError("MODEL_LOAD_FAILED", "Apple Speech locale is unavailable");
    }
    const addon = resolveAddon(config);
    let handle;
    try {
        handle = new addon.Recognizer(config.locale);
    }
    catch (error) {
        throw mapAppleError(error, "load");
    }
    try {
        await handle.open();
    }
    catch (error) {
        try {
            await handle.close();
        }
        catch {
            // The open failure is the actionable error; a failed cleanup is secondary.
        }
        throw mapAppleError(error, "load");
    }
    const options = transcribeOptions(config);
    let closed = false;
    return {
        async close() {
            if (closed)
                return;
            closed = true;
            try {
                await handle.close();
            }
            catch (error) {
                throw mapAppleError(error, "close");
            }
        },
        async recognize(samples) {
            if (closed) {
                throw new FunAsrError("MODEL_LOAD_FAILED", "Apple Speech recognizer is closed");
            }
            if (!(samples instanceof Float32Array) || samples.length === 0) {
                throw new FunAsrError("MODEL_INFERENCE_FAILED", "Apple Speech received empty audio");
            }
            if (samples.length > MAX_INPUT_SAMPLES) {
                throw new FunAsrError("RESOURCE_LIMIT", "Apple Speech input exceeds the recognizer chunk bound");
            }
            const started = performance.now();
            let transcript;
            try {
                transcript = await handle.transcribe(samples, options);
            }
            catch (error) {
                throw mapAppleError(error, "inference");
            }
            const inferenceMs = Math.max(0, performance.now() - started);
            try {
                return appleChunkDraft(transcript, {
                    durationMs: (samples.length * 1_000) / SAMPLE_RATE,
                    featureFrames: Math.max(1, Math.round(samples.length / FRAME_SAMPLES)),
                    inferenceMs,
                });
            }
            catch (error) {
                if (error instanceof FunAsrError)
                    throw error;
                throw new FunAsrError("MODEL_INFERENCE_FAILED", "Apple Speech returned an invalid transcript", { cause: error });
            }
        },
    };
}
//# sourceMappingURL=recognizer.js.map