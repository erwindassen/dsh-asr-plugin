import { FunAsrError } from "../funasr/errors.js";
import type { FunAsrChunkDraft } from "../funasr/pipeline.js";
import { appendToken } from "../funasr/text.js";

/** Apple Speech is self-punctuating; a chunk never exceeds this token count. */
export const APPLE_MAX_TOKENS = 20_000;

const WHITESPACE = /^\s$/u;
const WORD_CHARACTER = /^[\p{L}\p{N}\p{M}]$/u;
const CJK_CHARACTER = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]$/u;
const DIGIT = /^[0-9]$/u;

export interface AppleSpeechRun {
  readonly text: string;
  readonly startMs: number;
  readonly endMs: number;
}

export interface AppleSpeechTranscriptLike {
  readonly runs: readonly AppleSpeechRun[];
}

export interface AppleChunkText {
  readonly puncInput: string;
  readonly punctuation: {
    readonly ids: readonly number[];
    readonly list: readonly string[];
  };
  readonly rawText: string;
  readonly timestampsMs: readonly (readonly [number, number])[];
  readonly tokenCount: number;
  readonly tokens: readonly string[];
}

export interface AppleChunkDraftOptions {
  readonly durationMs: number;
  readonly featureFrames: number;
  readonly inferenceMs: number;
}

interface PendingToken {
  readonly runIndex: number;
  readonly text: string;
  weight: number;
  mark: string;
}

interface TokenGroup {
  readonly tokens: PendingToken[];
}

interface RunTime {
  readonly startMs: number;
  readonly endMs: number;
}

function inferenceFailure(message: string, cause?: unknown): FunAsrError {
  return new FunAsrError(
    "MODEL_INFERENCE_FAILED",
    message,
    cause === undefined ? undefined : { cause },
  );
}

/**
 * Tokenizes the native attributed runs into word-like units. Latin/digit
 * sequences stay together (including internal apostrophes, hyphens and digit
 * separators); each Han/Kana/Hangul character is its own word-like unit.
 * Punctuation clusters fold onto the preceding token, or prefix the first
 * token when they lead the chunk. Punctuation with no word at all is kept as
 * its own token so the pipeline still receives a valid non-empty draft.
 */
function buildTokens(result: AppleSpeechTranscriptLike): PendingToken[] {
  const runs = result.runs;
  if (!Array.isArray(runs)) throw inferenceFailure("Apple Speech result is invalid");
  const tokens: PendingToken[] = [];
  let word = "";
  let wordRun = 0;
  let cluster = "";
  let clusterRun = 0;
  let prefix = "";
  let prefixRun = 0;

  const pushToken = (text: string, runIndex: number): void => {
    tokens.push({ mark: "", runIndex, text, weight: Math.max(1, Array.from(text).length) });
  };

  const flushWord = (): void => {
    if (word === "") return;
    const text = prefix === "" ? word : prefix + word;
    prefix = "";
    word = "";
    pushToken(text, wordRun);
  };

  const flushCluster = (): void => {
    if (cluster === "") return;
    if (tokens.length > 0) {
      tokens[tokens.length - 1]!.mark += cluster;
    } else {
      if (prefix === "") prefixRun = clusterRun;
      prefix += cluster;
    }
    cluster = "";
  };

  for (let runIndex = 0; runIndex < runs.length; runIndex += 1) {
    const run = runs[runIndex]!;
    if (typeof run?.text !== "string") throw inferenceFailure("Apple Speech result is invalid");
    const text: string = run.text;
    const characters = Array.from(text);
    for (let index = 0; index < characters.length; index += 1) {
      const character = characters[index]!;
      if (WHITESPACE.test(character)) {
        flushWord();
        flushCluster();
        continue;
      }
      if (CJK_CHARACTER.test(character)) {
        flushWord();
        flushCluster();
        const text = prefix === "" ? character : prefix + character;
        prefix = "";
        pushToken(text, runIndex);
        continue;
      }
      if (WORD_CHARACTER.test(character)) {
        flushCluster();
        if (word === "") wordRun = runIndex;
        word += character;
        continue;
      }
      const next = characters[index + 1];
      // A punctuation cluster between word characters is part of the word:
      // "don't", "well-known" and "3.14" stay single word-like units.
      if ((character === "'" || character === "\u2019" || character === "-") && word !== "" &&
        next !== undefined && WORD_CHARACTER.test(next)) {
        flushCluster();
        word += character;
        continue;
      }
      if ((character === "." || character === ",") && DIGIT.test(word.slice(-1)) &&
        next !== undefined && DIGIT.test(next)) {
        flushCluster();
        word += character;
        continue;
      }
      flushWord();
      if (cluster === "") clusterRun = runIndex;
      cluster += character;
    }
    flushWord();
    flushCluster();
  }

  if (tokens.length === 0 && prefix !== "") {
    // The chunk contains punctuation only. The pipeline allows a punctuation
    // token with the "no break" id, so keep the marks instead of dropping them.
    pushToken(prefix, prefixRun);
  }
  return tokens;
}

function allocate(
  weights: readonly number[],
  start: number,
  end: number,
): Array<readonly [number, number]> | undefined {
  const count = weights.length;
  if (count === 0) return [];
  if (end - start < count) return undefined;
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const output: Array<readonly [number, number]> = [];
  let cursor = start;
  let cumulative = 0;
  for (let index = 0; index < count; index += 1) {
    cumulative += weights[index]!;
    const ideal = start + Math.round(((end - start) * cumulative) / total);
    const remaining = count - index - 1;
    const maximumEnd = end - remaining;
    const tokenEnd = Math.min(maximumEnd, Math.max(cursor + 1, ideal));
    output.push([cursor, tokenEnd]);
    cursor = tokenEnd;
  }
  return cursor <= end ? output : undefined;
}

function runTimes(runs: readonly AppleSpeechRun[]): RunTime[] {
  return runs.map((run) => {
    if (typeof run?.text !== "string" || !Number.isFinite(run.startMs) || !Number.isFinite(run.endMs) ||
      run.startMs < 0 || run.endMs < run.startMs) {
      throw inferenceFailure("Apple Speech run timestamps are invalid");
    }
    return { startMs: Math.round(run.startMs), endMs: Math.round(run.endMs) };
  });
}

function timestampsFor(
  tokens: readonly PendingToken[],
  runs: readonly AppleSpeechRun[],
  span: number,
): Array<readonly [number, number]> {
  const times = runTimes(runs);
  const groups: TokenGroup[] = [];
  for (const token of tokens) {
    const previous = groups[groups.length - 1];
    if (previous === undefined || previous.tokens[0]!.runIndex !== token.runIndex) {
      groups.push({ tokens: [token] });
    } else {
      previous.tokens.push(token);
    }
  }
  // Runs that carry an audio range keep it; zero-length runs (the native
  // addon reports a missing audioTimeRange as 0/0) fall back to the gap
  // between their timed neighbours, scaled by token weight.
  const ranges: Array<readonly [number, number] | undefined> = [];
  let previousEnd = 0;
  for (const group of groups) {
    const time = times[group.tokens[0]!.runIndex]!;
    let start = Math.min(time.startMs, span);
    const end = Math.min(time.endMs, span);
    if (end > start && start < span) {
      start = Math.max(start, previousEnd);
      if (end > start) {
        ranges.push([start, end]);
        previousEnd = end;
        continue;
      }
    }
    ranges.push(undefined);
  }

  const allocations: Array<Array<readonly [number, number]> | undefined> = ranges.map(() => undefined);
  let fallback = false;
  let index = 0;
  while (index < groups.length) {
    const range = ranges[index];
    if (range !== undefined) {
      const allocation = allocate(groups[index]!.tokens.map((token) => token.weight), range[0], range[1]);
      if (allocation === undefined) {
        fallback = true;
        break;
      }
      allocations[index] = allocation;
      index += 1;
      continue;
    }
    let stop = index;
    while (stop < groups.length && ranges[stop] === undefined) stop += 1;
    const gapStart = index === 0 ? 0 : ranges[index - 1]![1];
    const gapEnd = stop < groups.length ? ranges[stop]![0] : span;
    const weights: number[] = [];
    for (let group = index; group < stop; group += 1) {
      weights.push(...groups[group]!.tokens.map((token) => token.weight));
    }
    const allocation = allocate(weights, gapStart, gapEnd);
    if (allocation === undefined) {
      fallback = true;
      break;
    }
    let offset = 0;
    for (let group = index; group < stop; group += 1) {
      const count = groups[group]!.tokens.length;
      allocations[group] = allocation.slice(offset, offset + count);
      offset += count;
    }
    index = stop;
  }

  let timestamps: Array<readonly [number, number]> = [];
  if (fallback) {
    // One degenerate run made its own range unusable: project the whole chunk
    // proportionally instead of emitting anything malformed.
    const allocation = allocate(tokens.map((token) => token.weight), 0, span);
    if (allocation === undefined) throw inferenceFailure("Apple Speech chunk is too short for its tokens");
    timestamps = allocation;
  } else {
    for (const allocation of allocations) {
      if (allocation === undefined) throw inferenceFailure("Apple Speech timestamps are invalid");
      timestamps.push(...allocation);
    }
  }
  let previousTokenEnd = 0;
  for (const [start, end] of timestamps) {
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < previousTokenEnd ||
      start < 0 || end <= start || end > span || start >= span) {
      throw inferenceFailure("Apple Speech timestamps are invalid");
    }
    previousTokenEnd = end;
  }
  return timestamps;
}

/**
 * Shapes the native `runs` into the word-level fields of a FunASR chunk draft.
 * Timestamps are contiguous, non-overlapping and inside `durationMs`; a chunk
 * whose invariants cannot be satisfied is rejected with `FunAsrError`.
 */
export function appleChunkText(
  result: AppleSpeechTranscriptLike,
  durationMs: number,
): AppleChunkText {
  if (!Number.isFinite(durationMs) || durationMs <= 0) {
    throw inferenceFailure("Apple Speech chunk duration is invalid");
  }
  const span = Math.floor(durationMs);
  if (span < 1) throw inferenceFailure("Apple Speech chunk duration is invalid");
  const tokens = buildTokens(result);
  if (tokens.length > APPLE_MAX_TOKENS) {
    throw new FunAsrError("RESOURCE_LIMIT", "Too many Apple Speech tokens");
  }
  if (tokens.length === 0) {
    return {
      puncInput: "",
      punctuation: { ids: [], list: ["_", "_"] },
      rawText: "",
      timestampsMs: [],
      tokenCount: 0,
      tokens: [],
    };
  }
  if (tokens.length > span) {
    throw inferenceFailure("Apple Speech chunk is too short for its tokens");
  }
  const timestampsMs = timestampsFor(tokens, result.runs, span);
  // Shared FunASR convention: index 0 is the unknown slot, index 1 is the
  // no-break sentinel (`_`), and real marks start at index 2.
  const list: string[] = ["_", "_"];
  const ids: number[] = [];
  let rawText = "";
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]!;
    if (token.mark === "") {
      ids.push(1);
    } else {
      let id = list.indexOf(token.mark);
      if (id < 0) {
        list.push(token.mark);
        id = list.length - 1;
      }
      ids.push(id);
    }
    rawText = appendToken(rawText, token.text);
    if (token.mark !== "") rawText += token.mark;
  }
  const puncInput = tokens.map((token) => token.text).join(" ").trim();
  const raw = rawText.trim();
  if (raw === "" || puncInput === "") {
    throw inferenceFailure("Apple Speech returned an empty or invalid speech result");
  }
  return {
    puncInput,
    punctuation: { ids, list },
    rawText: raw,
    timestampsMs,
    tokenCount: tokens.length,
    tokens: tokens.map((token) => token.text),
  };
}

/**
 * Builds the complete `FunAsrChunkDraft` the pipeline validates. `durationMs`
 * and `featureFrames` come from the chunk that was handed to the addon.
 */
export function appleChunkDraft(
  result: AppleSpeechTranscriptLike,
  options: AppleChunkDraftOptions,
): FunAsrChunkDraft {
  if (!Number.isSafeInteger(options.featureFrames) || options.featureFrames <= 0 ||
    !Number.isFinite(options.inferenceMs) || options.inferenceMs < 0) {
    throw inferenceFailure("Apple Speech chunk timing is invalid");
  }
  return {
    featureFrames: options.featureFrames,
    frontendMs: 0,
    inferenceMs: options.inferenceMs,
    ...appleChunkText(result, options.durationMs),
  };
}
