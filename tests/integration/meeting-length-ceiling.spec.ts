import { rm } from "node:fs/promises";

import { afterEach, expect, it } from "vitest";

import { MAX_AUDIO_DURATION_MS } from "../../src/audio/audio-limits.js";
import { buildRecordingTimeline } from "../../src/audio/recording-timeline.js";
import { MAX_AUDIO_FRAMES, PCM_SAMPLE_RATE } from "../../src/audio/wav-reader.js";
import { validateTranscriptCandidate } from "../../src/storage/validation.js";
import type { MeetingRepository } from "../../src/storage/meeting-repository.js";
import {
  createTemporaryMeetingRepository,
  importRunId,
  meetingId,
} from "../helpers/meeting-repository-fixture.js";

const roots: string[] = [];
const repositories: MeetingRepository[] = [];

const SIX_HOURS_MS = 6 * 60 * 60 * 1_000;
const EIGHT_HOURS_MS = 8 * 60 * 60 * 1_000;

async function createRepository(): Promise<MeetingRepository> {
  const temporary = await createTemporaryMeetingRepository();
  roots.push(temporary.root);
  repositories.push(temporary.repository);
  return temporary.repository;
}

afterEach(async () => {
  for (const repository of repositories.splice(0)) repository.close();
  for (const root of roots.splice(0)) await rm(root, { recursive: true });
});

function commit(durationMs: number, nowMs: number) {
  return {
    meetingId: meetingId(1),
    runId: importRunId(1),
    baseVersion: 0,
    resultStatus: "completed" as const,
    resultReason: null,
    durationMs,
    sourceSizeBytes: 48_044,
    sourceSha256: "c".repeat(64),
    engineFingerprint: "a".repeat(64),
    segments: [
      { seq: 0, startMs: 0, endMs: durationMs, speakerLabel: "Speaker A", text: "长会议正文" },
    ],
    nowMs,
  };
}

it("persists a six-hour and an eight-hour meeting that the four-hour bound used to reject", async () => {
  for (const [index, durationMs] of [SIX_HOURS_MS, EIGHT_HOURS_MS].entries()) {
    const repository = await createRepository();
    repository.createRecording({
      meetingId: meetingId(1),
      title: `Long meeting ${index}`,
      runId: importRunId(1),
      nowMs: 1_000,
    });
    repository.recordRecordingStarted({
      meetingId: meetingId(1),
      runId: importRunId(1),
      startedAtMs: 1_100,
    });
    repository.beginRecordingFinalization({
      meetingId: meetingId(1),
      runId: importRunId(1),
      baseVersion: 0,
      recordingEndedAtMs: 1_150,
      nowMs: 1_200,
    });

    const committed = repository.commitTranscript(commit(durationMs, 3_000));

    expect(committed).toMatchObject({
      outcome: "committed",
      meeting: { status: "completed", durationMs },
    });
    expect(repository.getMeeting(meetingId(1))).toMatchObject({
      status: "completed",
      durationMs,
    });
  }
});

it("accepts a transcript candidate up to one day of audio and nothing beyond it", () => {
  expect(() => validateTranscriptCandidate(commit(EIGHT_HOURS_MS, 3_000))).not.toThrow();
  expect(() => validateTranscriptCandidate(commit(MAX_AUDIO_DURATION_MS, 3_000))).not.toThrow();
  expect(() => validateTranscriptCandidate(commit(MAX_AUDIO_DURATION_MS + 1, 3_000)))
    .toThrowError(expect.objectContaining({ code: "INVALID_INPUT" }));
});

it("builds a six-hour and an eight-hour recording timeline from five-second chunks", () => {
  const fiveSeconds = 5_000_000;
  for (const durationUs of [SIX_HOURS_MS * 1_000, EIGHT_HOURS_MS * 1_000]) {
    const count = durationUs / fiveSeconds;
    const chunks = Array.from({ length: count }, (_, index) => ({
      id: `chunk-${String(index).padStart(6, "0")}`,
      track: "mic" as const,
      path: `mic/${String(index).padStart(6, "0")}.wav`,
      startUs: index * fiveSeconds,
      endUs: (index + 1) * fiveSeconds,
      frameCount: (5_000_000 * PCM_SAMPLE_RATE) / 1_000_000,
    }));

    const timeline = buildRecordingTimeline(chunks);

    expect(timeline.frameCount).toBe((durationUs / 1_000) * (PCM_SAMPLE_RATE / 1_000));
    expect(timeline.chunks).toHaveLength(count);
    expect(timeline.frameCount).toBeLessThan(MAX_AUDIO_FRAMES);
  }
});
