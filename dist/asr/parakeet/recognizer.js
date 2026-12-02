import { createRequire } from "node:module";
import { MAX_ASR_CHUNK_MS } from "../vad-regions.js";
import { FunAsrError } from "../funasr/errors.js";
import { createSession } from "../funasr/onnx.js";
import { parakeetChunkText } from "./text.js";
const require = createRequire(import.meta.url);
const SAMPLE_RATE = 16_000;
const DEFAULT_THREADS = 2;
const FEA_T = 101;
const FEA_T_STRIDE = 8;
const N_MELS = 80;
const PRE_DECODE_WINDOW_FRAMES = 500;
const PRE_DECODE_LOOKAHEAD_FRAMES = 10;
const MEL_LOG_ZERO_GUARD = 1e-5;
const PRE_ENCODE_INPUTS = Object.freeze(["processed_signal", "processed_signal_len"]);
const PRE_ENCODE_OUTPUTS = Object.freeze(["encoder_output", "encoded_lengths"]);
/**
 * The transducer encoder allocates memory proportional to the decoded span and
 * its relative-position encoding aborts the process when the span exceeds its
 * broadcast bound. Reject an oversized span here so the Worker reports a
 * bounded inference failure instead of the runtime killing the process.
 */
const MAX_INPUT_SAMPLES = (MAX_ASR_CHUNK_MS * SAMPLE_RATE) / 1_000;
function loadSherpa() {
    try {
        return require("sherpa-onnx-node");
    }
    catch (error) {
        throw new FunAsrError("MODEL_LOAD_FAILED", "sherpa-onnx runtime is unavailable", { cause: error });
    }
}
function recognizerConfig(paths, numThreads) {
    return {
        featConfig: { sampleRate: SAMPLE_RATE, featureDim: 80 },
        modelConfig: {
            transducer: { encoder: paths.encoderPath, decoder: paths.decoderPath, joiner: paths.joinerPath },
            tokens: paths.tokensPath,
            numThreads,
            provider: "cpu",
            debug: 0,
        },
        decodingMethod: "greedy_search",
    };
}
function resultDraft(result, samples) {
    const durationMs = Math.max(1, Math.round((samples / SAMPLE_RATE) * 1_000));
    const text = parakeetChunkText({
        tokens: result.tokens ?? [],
        timestamps: result.timestamps ?? [],
    }, durationMs);
    return {
        featureFrames: Math.max(1, Math.round(samples / 160)),
        frontendMs: 0,
        inferenceMs: 0,
        puncInput: text.puncInput,
        punctuation: text.punctuation,
        rawText: text.rawText,
        timestampsMs: text.timestampsMs,
        tokenCount: text.tokens.length,
        tokens: text.tokens,
    };
}
/**
 * Loads a transducer recognizer for one audio span. The caller recycles it
 * through `createParakeetSessionRecycler`; `close` releases the native session.
 * NeMo v3 checkpoints emit casing and punctuation, so no separate punctuator is
 * loaded for this engine.
 */
export async function loadParakeetRecognizer(config) {
    const sherpa = loadSherpa();
    const numThreads = config.numThreads ?? DEFAULT_THREADS;
    let recognizer;
    try {
        recognizer = new sherpa.OfflineRecognizer(recognizerConfig(config.paths, numThreads));
    }
    catch (error) {
        throw new FunAsrError("MODEL_LOAD_FAILED", "Parakeet recognizer failed to load", { cause: error });
    }
    const preEncoder = await loadPreEncoder(config.paths.encoderPath);
    return {
        preEncoded: preEncoder !== null,
        async close() {
            recognizer = undefined;
            await preEncoder?.release().catch(() => undefined);
        },
        async recognize(samples) {
            if (!(samples instanceof Float32Array) || samples.length === 0) {
                throw new FunAsrError("MODEL_INFERENCE_FAILED", "Parakeet received empty audio");
            }
            if (samples.length > MAX_INPUT_SAMPLES) {
                throw new FunAsrError("RESOURCE_LIMIT", "Parakeet input exceeds the recognizer chunk bound");
            }
            const decode = async () => {
                recognizer.decode(stream);
                return recognizer.getResult(stream);
            };
            const stream = recognizer.createStream();
            stream.acceptWaveform({ samples, sampleRate: SAMPLE_RATE });
            const started = performance.now();
            let result;
            try {
                if (preEncoder === null)
                    result = await decode();
                else
                    result = (await preEncode(preEncoder, recognizer, stream)) ?? (await decode());
            }
            catch (error) {
                if (error instanceof FunAsrError)
                    throw error;
                throw new FunAsrError("MODEL_INFERENCE_FAILED", "Parakeet recognition failed", { cause: error });
            }
            const inferenceMs = performance.now() - started;
            return { ...resultDraft(result, samples.length), inferenceMs };
        },
    };
}
/**
 * Loads a second copy of the encoder graph through ONNX Runtime so it can be
 * decoded ahead of sherpa and released to shrink the session arena.
 *
 * Returns null when the graph does not expose the NeMo input and output names:
 * the recognizer then keeps sherpa's own encoder, which is correct but grows
 * the arena with every chunk.
 */
async function loadPreEncoder(encoderPath) {
    let session;
    try {
        session = await createSession(encoderPath, PRE_ENCODE_INPUTS, PRE_ENCODE_OUTPUTS);
        return session;
    }
    catch {
        return null;
    }
}
/**
 * Runs the encoder for the whole chunk through ONNX Runtime before sherpa
 * decodes, so the arena is released once per chunk instead of growing across
 * the meeting.
 *
 * sherpa-onnx treats a stream that received mel features instead of raw audio
 * as if its encoder had run, and `preEncode` then supplies the frames produced
 * here. NeMo transducer encoders are convolution stacks, so every window carries
 * a margin of frames on both sides and the margin is trimmed again, keeping each
 * decoded frame's receptive field inside its own window.
 *
 * Returns null when the runtime cannot take this path, and the caller then
 * falls back to sherpa's own encoder.
 */
async function preEncode(encoder, recognizer, stream) {
    const internals = recognizer;
    if (typeof internals.preEncode !== "function" || internals.featConfig?.featureDim !== N_MELS) {
        return null;
    }
    const features = stream
        .getFeatures?.(FEA_T);
    if (!(features instanceof Float32Array) || features.length === 0 || features.length % N_MELS !== 0) {
        return null;
    }
    const { Tensor } = await import("onnxruntime-node");
    const { requireFloatTensor } = await import("../funasr/onnx.js");
    const frameCount = features.length / N_MELS;
    const stride = Math.max(1, Math.round(FEA_T / FEA_T_STRIDE));
    const margin = PRE_DECODE_LOOKAHEAD_FRAMES * stride;
    const windows = [];
    let hidden = 0;
    for (let start = 0; start < frameCount; start += PRE_DECODE_WINDOW_FRAMES) {
        const end = Math.min(start + PRE_DECODE_WINDOW_FRAMES, frameCount);
        const from = Math.max(0, start - margin);
        const to = Math.min(frameCount, end + margin);
        const length = to - from;
        const input = new Float32Array(length * N_MELS);
        input.set(features.subarray(from * N_MELS, to * N_MELS));
        for (let index = 0; index < input.length; index += 1) {
            input[index] = Math.max(input[index], MEL_LOG_ZERO_GUARD);
        }
        const results = await encoder.run({
            processed_signal: new Tensor("float32", input, [1, N_MELS, length]),
            processed_signal_len: new Tensor("int32", [length], [1]),
        });
        try {
            const encoded = requireFloatTensor(results.encoder_output, "Parakeet encoder output");
            const encodedLength = requireInt32(results.encoded_lengths).data[0];
            const dims = encoded.dims;
            const keepFrom = Math.round((start - from) / stride);
            const keepTo = Math.round((end - from) / stride);
            if (dims.length !== 3 || dims[0] !== 1 || dims[2] !== encodedLength || keepTo > encodedLength) {
                throw new FunAsrError("MODEL_INFERENCE_FAILED", "Parakeet encoder output shape is invalid");
            }
            hidden = dims[1];
            const data = encoded.data;
            windows.push(new Float32Array(data.subarray(keepFrom * hidden, keepTo * hidden)));
        }
        finally {
            for (const value of Object.values(results))
                value.dispose();
        }
    }
    const kept = windows.reduce((sum, window) => sum + window.length / hidden, 0);
    const total = new Float32Array(kept * hidden);
    let offset = 0;
    for (const window of windows) {
        total.set(window, offset);
        offset += window.length;
    }
    internals.preEncode({ encoder_out: new Tensor("float32", total, [1, kept, hidden]) });
    recognizer.decode(stream);
    return recognizer.getResult(stream);
}
function requireInt32(value) {
    const tensor = value;
    if (!(tensor?.data instanceof Int32Array)) {
        throw new FunAsrError("MODEL_INFERENCE_FAILED", "Parakeet encoder length is invalid");
    }
    return { data: tensor.data };
}
//# sourceMappingURL=recognizer.js.map