import { expect, it } from "vitest";

import {
  buildRecordingTimeline,
  renderRecordingWindow,
  type RecordingChunk,
} from "../../src/audio/recording-timeline.js";

function chunk(
  id: string,
  track: "mic" | "system",
  startUs: number,
  endUs: number,
): RecordingChunk {
  return { id, track, startUs, endUs, frameCount: Math.round((endUs - startUs) * 0.016) };
}

it("mixes single, dual, gap and off-on chunks on one absolute timeline", async () => {
  const timeline = buildRecordingTimeline([
    chunk("mic-1", "mic", 1_000_000, 1_002_000),
    chunk("mic-2", "mic", 1_004_000, 1_005_000),
    chunk("system-1", "system", 1_001_000, 1_003_000),
  ]);
  const samples = new Map([
    ["mic-1", new Float32Array(32).fill(0.25)],
    ["mic-2", new Float32Array(16).fill(0.5)],
    ["system-1", new Float32Array(32).fill(-0.25)],
  ]);

  expect(timeline).toMatchObject({ originUs: 1_000_000, frameCount: 80 });
  const mixed = await renderRecordingWindow(timeline, 0, 80, async (item, start, end) => (
    samples.get(item.id)!.slice(start, end)
  ));

  expect([...mixed]).toEqual([
    ...new Array(16).fill(0.25),
    ...new Array(16).fill(0),
    ...new Array(16).fill(-0.25),
    ...new Array(16).fill(0),
    ...new Array(16).fill(0.5),
  ]);
});

function fiveSecondChunks(count: number): RecordingChunk[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `mic-${index}`,
    track: "mic" as const,
    startUs: index * 5_000_000,
    endUs: (index + 1) * 5_000_000,
    frameCount: 80_000,
  }));
}

it("accepts the five-second chunk count of a 183-minute meeting", () => {
  expect(buildRecordingTimeline(fiveSecondChunks(2_204)).chunks).toHaveLength(2_204);
});

it.each([
  ["six-hour", 6],
  ["eight-hour", 8],
])("builds a %s meeting timeline without a chunk or duration ceiling", (_label, hours) => {
  const durationMs = hours * 60 * 60_000;
  const count = durationMs / 5_000;
  const timeline = buildRecordingTimeline(fiveSecondChunks(count));
  expect(timeline.chunks).toHaveLength(count);
  expect(timeline.originUs).toBe(0);
  expect(timeline.frameCount).toBe(count * 80_000);
  // The duration that used to be rejected by the four-hour bound.
  expect(durationMs).toBeGreaterThan(4 * 60 * 60_000);
});

it("builds an eight-hour timeline beyond the former 4096-chunk cap on both tracks", () => {
  const perTrack = (8 * 60 * 60) / 5;
  expect(perTrack).toBeGreaterThan(4_096);
  const chunks: RecordingChunk[] = [
    ...fiveSecondChunks(perTrack),
    ...fiveSecondChunks(perTrack).map((item) => ({
      ...item,
      id: `system-${item.id}`,
      track: "system" as const,
    })),
  ];
  const timeline = buildRecordingTimeline(chunks);
  expect(timeline.chunks).toHaveLength(perTrack * 2);
  expect(timeline.frameCount).toBe(perTrack * 80_000);
});
