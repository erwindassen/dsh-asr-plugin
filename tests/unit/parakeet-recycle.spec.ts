import { describe, expect, it, vi, type Mock } from "vitest";

import {
  PARAKEET_SESSION_MAX_AGE_MS,
  PARAKEET_SESSION_MAX_SAMPLES,
  createParakeetSessionRecycler,
  sessionBoundRecognizer,
  settleReleasedMemory,
  type ParakeetSession,
} from "../../src/asr/parakeet/recycle.js";
import type { FunAsrChunkDraft } from "../../src/asr/funasr/pipeline.js";

const SAMPLE_RATE = 16_000;

function draft(samples: number): FunAsrChunkDraft {
  return {
    featureFrames: Math.max(1, Math.round(samples / 160)),
    frontendMs: 0,
    inferenceMs: 0,
    puncInput: "",
    punctuation: undefined,
    rawText: "",
    timestampsMs: null,
    tokenCount: 0,
    tokens: [],
  };
}

function session(): ParakeetSession & { readonly close: Mock; readonly recognize: Mock } {
  const recognize = vi.fn(async (samples: Float32Array) => draft(samples.length));
  const close = vi.fn(async () => undefined);
  return { close, recognize };
}

// A stable identity: the recycler only runs `settle` between sessions.
const settle = () => Promise.resolve();
const audio = (seconds: number) => new Float32Array(seconds * SAMPLE_RATE);

describe("Parakeet session recycler", () => {
  it("keeps one session while the decoded audio stays in budget", async () => {
    const recycler = createParakeetSessionRecycler(
      { maxAgeMs: PARAKEET_SESSION_MAX_AGE_MS, maxSamples: PARAKEET_SESSION_MAX_SAMPLES },
      settle,
    );
    const first = session();
    const load = vi.fn(async () => first);
    await recycler.recognize(audio(30), load);
    await recycler.recognize(audio(30), load);
    expect(load).toHaveBeenCalledTimes(1);
    expect(first.close).not.toHaveBeenCalled();
    expect(first.recognize).toHaveBeenCalledTimes(2);
  });

  it("replaces the session once the budget would be exceeded", async () => {
    const recycler = createParakeetSessionRecycler(
      { maxAgeMs: PARAKEET_SESSION_MAX_AGE_MS, maxSamples: 60 * SAMPLE_RATE },
      settle,
    );
    const sessions = [session(), session(), session()];
    let index = 0;
    const load = vi.fn(async () => sessions[index++]!);
    await recycler.recognize(audio(40), load);
    await recycler.recognize(audio(40), load);
    await recycler.recognize(audio(10), load);
    expect(load).toHaveBeenCalledTimes(2);
    expect(sessions[0]!.close).toHaveBeenCalledTimes(1);
    expect(sessions[1]!.recognize).toHaveBeenCalledTimes(2);
  });

  it("replaces a session that reached its age even when audio is idle", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-01T10:00:00Z") });
    try {
      const recycler = createParakeetSessionRecycler(
        { maxAgeMs: PARAKEET_SESSION_MAX_AGE_MS, maxSamples: PARAKEET_SESSION_MAX_SAMPLES },
        settle,
      );
      const sessions = [session(), session()];
      let index = 0;
      const load = vi.fn(async () => sessions[index++]!);
      await recycler.recognize(audio(5), load);
      vi.setSystemTime(new Date("2026-12-01T10:11:00Z"));
      await recycler.recognize(audio(5), load);
      expect(load).toHaveBeenCalledTimes(2);
      expect(sessions[0]!.close).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("replaces a session after a failed recognition instead of decoding on it again", async () => {
    const recycler = createParakeetSessionRecycler(
      { maxAgeMs: PARAKEET_SESSION_MAX_AGE_MS, maxSamples: PARAKEET_SESSION_MAX_SAMPLES },
      settle,
    );
    const broken = session();
    broken.recognize.mockRejectedValueOnce(new Error("decode failed"));
    const healthy = session();
    const sessions = [broken, healthy];
    let index = 0;
    const load = vi.fn(async () => sessions[index++]!);
    await expect(recycler.recognize(audio(5), load)).rejects.toThrow("decode failed");
    await recycler.recognize(audio(5), load);
    expect(load).toHaveBeenCalledTimes(2);
    expect(broken.recognize).toHaveBeenCalledTimes(1);
    expect(healthy.recognize).toHaveBeenCalledTimes(1);
  });

  it("closes the open session and loads a new one afterwards", async () => {
    const recycler = createParakeetSessionRecycler(
      { maxAgeMs: PARAKEET_SESSION_MAX_AGE_MS, maxSamples: PARAKEET_SESSION_MAX_SAMPLES },
      settle,
    );
    const sessions = [session(), session()];
    let index = 0;
    const load = vi.fn(async () => sessions[index++]!);
    await recycler.recognize(audio(5), load);
    await recycler.close();
    expect(sessions[0]!.close).toHaveBeenCalledTimes(1);
    await recycler.recognize(audio(5), load);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("keeps the bound recognizer on the initial session while it has budget", async () => {
    const live = session();
    const replacement = session();
    const recycler = createParakeetSessionRecycler(
      { maxAgeMs: PARAKEET_SESSION_MAX_AGE_MS, maxSamples: 10 * SAMPLE_RATE }, settle,
    );
    const bound = sessionBoundRecognizer(live, recycler, async () => replacement);
    await bound.recognize(audio(2));
    expect(live.recognize.mock.calls.length).toBe(1);
    expect(replacement.recognize.mock.calls.length).toBe(0);
  });

  it("settles once per fresh session", async () => {
    const settleSpy = vi.fn(async () => undefined);
    const recycler = createParakeetSessionRecycler(
      { maxAgeMs: PARAKEET_SESSION_MAX_AGE_MS, maxSamples: 10 * SAMPLE_RATE },
      settleSpy,
    );
    // The first chunk opens a session and settles for its arena once.
    await recycler.recognize(audio(6), async () => session());
    expect(settleSpy).toHaveBeenCalledTimes(1);
    // Six seconds more still fit, so the session stays and nothing settles.
    await recycler.recognize(audio(3), async () => session());
    expect(settleSpy).toHaveBeenCalledTimes(1);
    // The chunk that would overflow is rejected before it reaches the session,
    // so a recycle reloads up to the budget and settles again.
    await recycler.recognize(audio(12), async () => session());
    expect(settleSpy).toHaveBeenCalledTimes(2);
  });
});

describe("session-bound recognizer", () => {
  it("recognizes on the session the recycler opened", async () => {
    const live = session();
    const recycler = createParakeetSessionRecycler(
      { maxAgeMs: PARAKEET_SESSION_MAX_AGE_MS, maxSamples: 10 * SAMPLE_RATE }, settle,
    );
    const bound = sessionBoundRecognizer(live, recycler, async () => live);
    await bound.recognize(audio(2));
    expect(live.recognize.mock.calls.length).toBe(1);
  });

  it("loads a replacement through the factory when the budget is spent", async () => {
    const live = session();
    const replacement = session();
    const load = vi.fn(async () => replacement);
    const recycler = createParakeetSessionRecycler(
      { maxAgeMs: PARAKEET_SESSION_MAX_AGE_MS, maxSamples: 10 * SAMPLE_RATE }, settle,
    );
    const bound = sessionBoundRecognizer(live, recycler, load);
    // The initial recognizer fills the whole 10 s budget, so the next chunk
    // has no room on it and the factory has to produce the replacement.
    await bound.recognize(audio(10));
    expect(live.recognize.mock.calls.length).toBe(1);
    await bound.recognize(audio(2));
    expect(load).toHaveBeenCalledTimes(1);
    expect(replacement.recognize.mock.calls.length).toBe(1);
    expect(live.close).toHaveBeenCalledTimes(1);
  });

  it("releases the loaded session when the bound recognizer closes", async () => {
    const live = session();
    const recycler = createParakeetSessionRecycler(
      { maxAgeMs: PARAKEET_SESSION_MAX_AGE_MS, maxSamples: 10 * SAMPLE_RATE }, settle,
    );
    const bound = sessionBoundRecognizer(live, recycler, async () => live);
    await bound.recognize(audio(2));
    await bound.close();
    expect(live.close).toHaveBeenCalledTimes(1);
    // The recycler is empty now, so the next recognition loads at the factory.
    const next = session();
    await recycler.recognize(audio(2), async () => next);
    expect(next.recognize.mock.calls.length).toBe(1);
  });
});

describe("recycler budgets", () => {
  it("covers a two-hour meeting with a bounded number of fresh sessions", () => {
    const meetingSamples = 2 * 60 * 60 * SAMPLE_RATE;
    expect(meetingSamples / PARAKEET_SESSION_MAX_SAMPLES).toBeLessThanOrEqual(12);
    expect(Math.ceil((2 * 60 * 60 * 1_000) / PARAKEET_SESSION_MAX_AGE_MS)).toBeLessThanOrEqual(12);
  });

  it("settles for a fixed pause that cannot stall a progress deadline", async () => {
    await expect(settleReleasedMemory(1)).resolves.toBeUndefined();
  });
});
