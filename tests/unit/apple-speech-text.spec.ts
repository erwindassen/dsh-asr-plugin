import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { FunAsrError } from "../../src/asr/funasr/errors.js";
import { buildSentenceBlocks } from "../../src/asr/funasr/text.js";
import { loadAppleRecognizer } from "../../src/asr/apple/recognizer.js";
import {
  APPLE_MAX_TOKENS,
  appleChunkDraft,
  appleChunkText,
} from "../../src/asr/apple/text.js";

const DURATION_MS = 4_000;

function expectValid(text: ReturnType<typeof appleChunkText>): void {
  expect(text.tokens).toHaveLength(text.tokenCount);
  expect(text.tokens).toHaveLength(text.punctuation.ids.length);
  expect(text.tokens).toHaveLength(text.timestampsMs.length);
  expect(text.punctuation.list[0]).toBe("_");
  expect(text.punctuation.list[1]).toBe("_");
  expect(text.rawText.trim()).toBe(text.rawText);
  expect(text.puncInput.trim()).toBe(text.puncInput);
  for (const id of text.punctuation.ids) {
    expect(Number.isInteger(id)).toBe(true);
    expect(id).toBeGreaterThanOrEqual(0);
    expect(id).toBeLessThan(text.punctuation.list.length);
  }
  let previousEnd = 0;
  for (const [start, end] of text.timestampsMs) {
    expect(Number.isInteger(start)).toBe(true);
    expect(Number.isInteger(end)).toBe(true);
    expect(start).toBeGreaterThanOrEqual(previousEnd);
    expect(end).toBeGreaterThan(start);
    expect(end).toBeLessThanOrEqual(DURATION_MS);
    previousEnd = end;
  }
}

describe("appleChunkText", () => {
  it("folds a punctuation cluster onto the preceding word", () => {
    const text = appleChunkText({
      runs: [{ text: "Hello, world! ", startMs: 0, endMs: 1_000 }],
    }, DURATION_MS);
    expectValid(text);
    expect(text.tokens).toEqual(["Hello", "world"]);
    expect(text.puncInput).toBe("Hello world");
    expect(text.rawText).toBe("Hello, world!");
    expect(text.punctuation.list[text.punctuation.ids[0]!]).toBe(",");
    expect(text.punctuation.list[text.punctuation.ids[1]!]).toBe("!");
    expect(text.punctuation.list).toEqual(["_", "_", ",", "!"]);
    expect(text.punctuation.ids).toEqual([2, 3]);
    expect(text.timestampsMs[0]![0]).toBe(0);
    expect(text.timestampsMs[0]![1]).toBeGreaterThan(0);
    expect(text.timestampsMs[1]![1]).toBeLessThanOrEqual(1_000);
  });

  it("only breaks sentence blocks at punctuation Apple actually emitted", () => {
    const text = appleChunkText({
      runs: [{ text: "Okay, testing again. Is this working now?", startMs: 0, endMs: 4_000 }],
    }, DURATION_MS);
    expectValid(text);
    // Unmarked words must resolve to the no-break sentinel, not to the first
    // real mark in the list; otherwise every word becomes its own block.
    expect(text.punctuation.list[text.punctuation.ids[1]!]).toBe("_");
    const blocks = buildSentenceBlocks(
      text.tokens,
      text.timestampsMs,
      text.punctuation.ids,
      text.punctuation.list,
      0,
      DURATION_MS,
    );
    expect(blocks.map((block) => block.text)).toEqual([
      "Okay,",
      "testing again.",
      "Is this working now?",
    ]);
  });

  it("keeps apostrophes, hyphens and decimal points inside words", () => {
    const text = appleChunkText({
      runs: [{ text: "don't well-known 3.14", startMs: 0, endMs: 1_000 }],
    }, DURATION_MS);
    expectValid(text);
    expect(text.tokens).toEqual(["don't", "well-known", "3.14"]);
    expect(text.rawText).toBe("don't well-known 3.14");
    expect(text.punctuation.list).toEqual(["_", "_"]);
    expect(text.punctuation.ids).toEqual([1, 1, 1]);
  });

  it("emits one token per CJK character and attaches trailing punctuation to the last one", () => {
    const text = appleChunkText({
      runs: [{ text: "你好世界。", startMs: 100, endMs: 1_100 }],
    }, DURATION_MS);
    expectValid(text);
    expect(text.tokens).toEqual(["你", "好", "世", "界"]);
    expect(text.puncInput).toBe("你 好 世 界");
    expect(text.rawText).toBe("你好世界。");
    expect(text.punctuation.list[text.punctuation.ids[3]!]).toBe("。");
    expect(text.timestampsMs[0]![0]).toBeGreaterThanOrEqual(100);
    expect(text.timestampsMs[3]![1]).toBeLessThanOrEqual(1_100);
  });

  it("keeps multi-mark clusters verbatim as one list entry", () => {
    const text = appleChunkText({
      runs: [{ text: "真的吗?! Wait……", startMs: 0, endMs: 1_000 }],
    }, DURATION_MS);
    expectValid(text);
    expect(text.tokens).toEqual(["真", "的", "吗", "Wait"]);
    expect(text.punctuation.list).toContain("?!");
    expect(text.punctuation.list).toContain("……");
    expect(text.rawText).toBe("真的吗?! Wait……");
    expect(text.puncInput).toBe("真 的 吗 Wait");
  });

  it("attaches leading punctuation to the first token", () => {
    const text = appleChunkText({
      runs: [{ text: "“Hello”, — yes", startMs: 0, endMs: 1_000 }],
    }, DURATION_MS);
    expectValid(text);
    expect(text.tokens).toEqual(["“Hello", "yes"]);
    expect(text.puncInput).toBe("“Hello yes");
    // An opening quote is kept with the first word; closing punctuation and
    // the following dash cluster onto the preceding token verbatim.
    expect(text.punctuation.list[text.punctuation.ids[0]!]).toBe('”,—');
    expect(text.punctuation.ids[1]).toBe(1);
    expect(text.rawText).toBe('“Hello”,— yes');
  });

  it("keeps punctuation-only output as one token with the no-break id", () => {
    const text = appleChunkText({ runs: [{ text: "……", startMs: 0, endMs: 1_000 }] }, DURATION_MS);
    expectValid(text);
    expect(text.tokens).toEqual(["……"]);
    expect(text.rawText).toBe("……");
    expect(text.puncInput).toBe("……");
    expect(text.punctuation.ids).toEqual([1]);
  });

  it("accepts an empty or whitespace-only transcript as zero tokens", () => {
    for (const runs of [[], [{ text: "", startMs: 0, endMs: 0 }], [{ text: " \n\t ", startMs: 10, endMs: 20 }]]) {
      const text = appleChunkText({ runs }, DURATION_MS);
      expect(text).toEqual({
        puncInput: "",
        punctuation: { ids: [], list: ["_", "_"] },
        rawText: "",
        timestampsMs: [],
        tokenCount: 0,
        tokens: [],
      });
    }
  });

  it("distributes timestamps across runs and falls back for untimed runs", () => {
    const timed = appleChunkText({
      runs: [
        { text: "Hello ", startMs: 200, endMs: 600 },
        { text: "世界", startMs: 600, endMs: 1_000 },
      ],
    }, DURATION_MS);
    expectValid(timed);
    expect(timed.tokens).toEqual(["Hello", "世", "界"]);
    expect(timed.timestampsMs[0]![0]).toBe(200);
    expect(timed.timestampsMs[2]![1]).toBe(1_000);

    const untimed = appleChunkText({
      runs: [
        { text: "Alpha ", startMs: 0, endMs: 0 },
        { text: "Beta", startMs: 500, endMs: 900 },
      ],
    }, DURATION_MS);
    expectValid(untimed);
    expect(untimed.timestampsMs[1]![0]).toBe(500);
  });

  it("rejects malformed transcripts and unusable timing", () => {
    const bad = (runs: unknown, durationMs = DURATION_MS) =>
      () => appleChunkText({ runs } as Parameters<typeof appleChunkText>[0], durationMs);
    const expectFailed = (input: () => unknown, message: RegExp) => {
      expect(input).toThrow(FunAsrError);
      expect(input).toThrow(message);
    };
    expectFailed(bad("not-a-list"), /Apple Speech result is invalid/);
    expectFailed(bad([null]), /Apple Speech result is invalid/);
    expectFailed(bad([{ text: 42, startMs: 0, endMs: 10 }]), /Apple Speech result is invalid/);
    expectFailed(bad([{ text: "Hi", startMs: -1, endMs: 10 }]), /run timestamps are invalid/);
    expectFailed(bad([{ text: "Hi", startMs: 10, endMs: 5 }]), /run timestamps are invalid/);
    expectFailed(bad([{ text: "Hi", startMs: Number.NaN, endMs: 10 }]), /run timestamps are invalid/);
    expectFailed(bad([{ text: "Hi", startMs: 0, endMs: 10 }], 0), /chunk duration is invalid/);
    expectFailed(bad([{ text: "Hi", startMs: 0, endMs: 10 }], Number.NaN), /chunk duration is invalid/);
    expectFailed(bad([{ text: "你好", startMs: 0, endMs: 10 }], 1), /too short for its tokens/);
    try {
      bad([{ text: "你好", startMs: 0, endMs: 10 }], 1)();
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(FunAsrError);
      expect((error as FunAsrError).code).toBe("MODEL_INFERENCE_FAILED");
    }
  });

  it("rejects a transcript above the token cap without truncating", () => {
    const runs = [{ text: "ab ".repeat(APPLE_MAX_TOKENS + 1), startMs: 0, endMs: DURATION_MS }];
    expect(() => appleChunkText({ runs }, DURATION_MS)).toThrow(FunAsrError);
    try {
      appleChunkText({ runs }, DURATION_MS);
      expect.unreachable();
    } catch (error) {
      expect((error as FunAsrError).code).toBe("RESOURCE_LIMIT");
    }
  });

  it("accepts the token cap when the audio span is long enough", () => {
    const text = appleChunkText(
      { runs: [{ text: "a ".repeat(APPLE_MAX_TOKENS), startMs: 0, endMs: APPLE_MAX_TOKENS }] },
      APPLE_MAX_TOKENS,
    );
    expect(text.tokenCount).toBe(APPLE_MAX_TOKENS);
    expect(text.tokens).toHaveLength(APPLE_MAX_TOKENS);
    expect(text.timestampsMs).toHaveLength(APPLE_MAX_TOKENS);
    expect(text.punctuation.ids).toHaveLength(APPLE_MAX_TOKENS);
  });
});

describe("appleChunkDraft", () => {
  it("passes timing through and validates it", () => {
    const transcript = { runs: [{ text: "Hello.", startMs: 0, endMs: 1_000 }] };
    const draft = appleChunkDraft(transcript, { durationMs: 4_000, featureFrames: 250, inferenceMs: 12.5 });
    expect(draft.featureFrames).toBe(250);
    expect(draft.frontendMs).toBe(0);
    expect(draft.inferenceMs).toBe(12.5);
    expect(draft.tokens).toEqual(["Hello"]);
    expect(draft.tokens).toHaveLength(draft.timestampsMs!.length);
    expect(() => appleChunkDraft(transcript, { durationMs: 4_000, featureFrames: 0, inferenceMs: 1 }))
      .toThrow(/chunk timing is invalid/);
    expect(() => appleChunkDraft(transcript, { durationMs: 4_000, featureFrames: 250, inferenceMs: -1 }))
      .toThrow(/chunk timing is invalid/);
  });
});

describe("Apple Speech real-addon soak", () => {
  const enabled = process.env.DSH_APPLE_SPEECH_SOAK === "1";
  it.skipIf(!enabled)("transcribes 1000 chunk drafts without breaking pipeline invariants", async (context) => {
    const addonPath = process.env.DSH_APPLE_SPEECH_ADDON_PATH ??
      join(process.cwd(), "dist", "native", `${process.platform}-${process.arch}`, "apple-speech.node");
    if (!existsSync(addonPath)) {
      context.skip();
      return;
    }
    const samples = new Float32Array(4_000);
    for (let index = 0; index < samples.length; index += 1) {
      samples[index] = 0.05 * Math.sin((2 * Math.PI * 220 * index) / 16_000);
    }
    let recognizer: Awaited<ReturnType<typeof loadAppleRecognizer>> | undefined;
    try {
      recognizer = await loadAppleRecognizer({ addonPath, locale: "zh_CN" });
    } catch {
      context.skip();
      return;
    }
    try {
      for (let chunk = 0; chunk < 1_000; chunk += 1) {
        const draft = await recognizer.recognize(samples);
        expect(draft.tokens).toHaveLength(draft.punctuation!.ids.length);
        expect(draft.tokens).toHaveLength(draft.timestampsMs!.length);
        expect(draft.punctuation!.list[0]).toBe("_");
        expect(draft.rawText.trim()).toBe(draft.rawText);
        expect(draft.puncInput.trim()).toBe(draft.puncInput);
        let previousEnd = 0;
        for (const [start, end] of draft.timestampsMs!) {
          expect(start).toBeGreaterThanOrEqual(previousEnd);
          expect(end).toBeGreaterThan(start);
          expect(end).toBeLessThanOrEqual(250);
          previousEnd = end;
        }
      }
    } finally {
      await recognizer.close();
    }
  }, 600_000);
});
