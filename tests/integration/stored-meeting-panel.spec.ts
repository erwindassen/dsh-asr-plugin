import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { afterEach, expect, it } from "vitest";

import { createStoredMeetingPanel } from "../../src/application/stored-meeting-panel.js";
import type { StoredMeetingAudioState } from "../../src/application/meeting-application.js";
import { openMeetingDatabase } from "../../src/storage/database.js";
import { openMeetingRepository, type MeetingRepository } from "../../src/storage/meeting-repository.js";
import { createOkfIngestionRepository } from "../../src/storage/okf-ingestion-repository.js";
import { recordAudioDeletion } from "./audio-deletion-support.js";

const MEETING_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const PARTIAL_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const IMPORT_RUN_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const PARTIAL_RUN_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

interface Fixture {
  readonly database: DatabaseSync;
  readonly panel: ReturnType<typeof createStoredMeetingPanel>;
  readonly meetings: MeetingRepository;
  readonly audioCalls: { meetingId: string; active: boolean }[];
  readonly audioStates: Map<string, StoredMeetingAudioState>;
}

const roots: string[] = [];
const databases: DatabaseSync[] = [];
const repositories: MeetingRepository[] = [];

async function createFixture(): Promise<Fixture> {
  const root = await mkdtemp(join(tmpdir(), "dsh-asr-stored-panel-"));
  roots.push(root);
  const filename = join(root, "meetings.sqlite3");
  const meetings = openMeetingRepository(filename);
  repositories.push(meetings);
  meetings.createImport({
    meetingId: MEETING_ID,
    title: "Weekly sync",
    sourceName: "weekly.wav",
    sourceFormat: "wav",
    sourceSizeBytes: 1_024,
    runId: IMPORT_RUN_ID,
    nowMs: 1_000,
  });
  meetings.commitTranscript({
    meetingId: MEETING_ID,
    runId: IMPORT_RUN_ID,
    baseVersion: 0,
    resultStatus: "completed",
    resultReason: null,
    durationMs: 5_000,
    engineFingerprint: "a".repeat(64),
    segments: [
      { seq: 0, startMs: 0, endMs: 1_000, speakerLabel: "Speaker A", text: "hello" },
      { seq: 1, startMs: 1_000, endMs: 2_500, speakerLabel: "Speaker B", text: "world" },
    ],
    nowMs: 2_000,
  });
  meetings.createImport({
    meetingId: PARTIAL_ID,
    title: "Voice memo",
    sourceName: "memo.m4a",
    sourceFormat: "m4a",
    sourceSizeBytes: 2_048,
    runId: PARTIAL_RUN_ID,
    nowMs: 3_000,
  });
  meetings.commitTranscript({
    meetingId: PARTIAL_ID,
    runId: PARTIAL_RUN_ID,
    baseVersion: 0,
    resultStatus: "partial",
    resultReason: "unknown_speaker_segments",
    durationMs: 9_000,
    engineFingerprint: "b".repeat(64),
    segments: [{ seq: 0, startMs: 0, endMs: 500, speakerLabel: "UNKNOWN", text: "note" }],
    nowMs: 4_000,
  });
  const database = openMeetingDatabase(filename);
  databases.push(database);
  const audioCalls: { meetingId: string; active: boolean }[] = [];
  const audioStates = new Map<string, StoredMeetingAudioState>();
  return {
    audioCalls,
    audioStates,
    database,
    meetings,
    panel: createStoredMeetingPanel({
      database: () => database,
      audio: async (meetingId, options) => {
        audioCalls.push({ active: options.active, meetingId });
        return audioStates.get(meetingId) ?? { present: false, removable: false, sizeBytes: 0 };
      },
    }),
  };
}

afterEach(async () => {
  for (const repository of repositories.splice(0)) repository.close();
  for (const database of databases.splice(0)) database.close();
  for (const root of roots.splice(0)) await rm(root, { force: true, recursive: true });
});

it("lists stored meetings newest first in the frozen row shape", async () => {
  const fixture = await createFixture();
  fixture.audioStates.set(MEETING_ID, { present: true, removable: true, sizeBytes: 4_096 });
  fixture.audioStates.set(PARTIAL_ID, { present: false, removable: false, sizeBytes: 0 });

  const page = await fixture.panel.listMeetings({});
  expect(page.items.map((item) => item.meeting_id)).toEqual([PARTIAL_ID, MEETING_ID]);
  expect(page.items[1]).toEqual({
    audio: { present: true, removable: true, size_bytes: 4_096 },
    duration_ms: 5_000,
    ingested_transcript_version: null,
    ingestion: {
      error_code: null, finished_at_ms: null, started_at_ms: null, state: "idle", transcript_version: null,
    },
    meeting_id: MEETING_ID,
    recording: false,
    started_at: new Date(1_000).toISOString(),
    status: "completed",
    title: "Weekly sync",
    transcribing: false,
    transcript_version: 1,
  });
  expect(page.items[0]?.status).toBe("partial");
  expect(page.items[0]?.audio).toEqual({ present: false, removable: false, size_bytes: 0 });
  // One audio probe per row, and none of them claims to be active.
  expect(fixture.audioCalls).toEqual([
    { active: false, meetingId: PARTIAL_ID },
    { active: false, meetingId: MEETING_ID },
  ]);
});

it("reports ingestion only when the stored knowledge matches the transcript", async () => {
  const fixture = await createFixture();
  const ingestion = createOkfIngestionRepository(fixture.database);
  ingestion.beginAttempt({
    meetingId: MEETING_ID, transcriptVersion: 1, directory: "/tmp/bundle", startedAtMs: 10_000,
  });
  ingestion.finishAttempt({
    meetingId: MEETING_ID, transcriptVersion: 1, directory: "/tmp/bundle",
    state: "succeeded", finishedAtMs: 11_000,
  });

  const [entry] = (await fixture.panel.listMeetings({ limit: 1 })).items;
  expect(entry?.meeting_id).toBe(PARTIAL_ID);
  const both = await fixture.panel.listMeetings({});
  const weekly = both.items.find((item) => item.meeting_id === MEETING_ID);
  expect(weekly?.ingested_transcript_version).toBe(1);
  expect(weekly?.ingestion).toEqual({
    error_code: null, finished_at_ms: 11_000, started_at_ms: 10_000, state: "succeeded", transcript_version: 1,
  });

  // A newer, failed attempt is the latest word and must hide the old success.
  ingestion.beginAttempt({
    meetingId: MEETING_ID, transcriptVersion: 1, directory: "/tmp/bundle", startedAtMs: 12_000,
  });
  ingestion.finishAttempt({
    meetingId: MEETING_ID, transcriptVersion: 1, directory: "/tmp/bundle",
    state: "failed", errorCode: "OKF_WRITE_FAILED", errorMessage: "disk full", finishedAtMs: 13_000,
  });
  const after = (await fixture.panel.listMeetings({})).items.find((item) => item.meeting_id === MEETING_ID);
  expect(after?.ingested_transcript_version).toBeNull();
  expect(after?.ingestion).toMatchObject({ error_code: "OKF_WRITE_FAILED", state: "failed" });
});

it("marks rows the live application is running as transcribing and non-removable", async () => {
  const fixture = await createFixture();
  const panel = createStoredMeetingPanel({
    database: () => fixture.database,
    audio: async (meetingId, options) => {
      fixture.audioCalls.push({ active: options.active, meetingId });
      return { present: true, removable: !options.active, sizeBytes: 10 };
    },
    activeJobIdFor: (meeting) => (meeting.meetingId === MEETING_ID ? "job-1" : null),
  });
  const weekly = (await panel.listMeetings({})).items.find((item) => item.meeting_id === MEETING_ID);
  expect(weekly?.transcribing).toBe(true);
  expect(weekly?.audio.removable).toBe(false);
  const memo = (await panel.listMeetings({})).items.find((item) => item.meeting_id === PARTIAL_ID);
  expect(memo?.transcribing).toBe(false);
});

it("keeps the meeting and its transcript after the audio deletion is recorded", async () => {
  const fixture = await createFixture();
  const before = (await fixture.panel.listMeetings({})).items.find((item) => item.meeting_id === MEETING_ID);
  recordAudioDeletion(fixture.database, MEETING_ID, 5_000);
  const after = await fixture.panel.listMeetings({});
  const weekly = after.items.find((item) => item.meeting_id === MEETING_ID);
  // Only the audio facts may change here; the meeting, its transcript version
  // and its ingestion history stay exactly as before.
  expect(weekly).toEqual({ ...before, audio: weekly?.audio });
  expect(weekly?.transcript_version).toBe(1);
  const transcript = await fixture.panel.meetingTranscript({ meetingId: MEETING_ID });
  expect(transcript.segments).toHaveLength(2);
});

it("returns the committed transcript of one meeting as RPC segments", async () => {
  const fixture = await createFixture();
  fixture.audioStates.set(MEETING_ID, { present: true, removable: true, sizeBytes: 8 });

  const value = await fixture.panel.meetingTranscript({ meetingId: MEETING_ID });
  expect(value).toMatchObject({
    audio: { present: true, removable: true, size_bytes: 8 },
    duration_ms: 5_000,
    ingestion: { state: "idle" },
    meeting_id: MEETING_ID,
    started_at: new Date(1_000).toISOString(),
    title: "Weekly sync",
    transcript_version: 1,
  });
  expect(value.segments).toEqual([
    { endMs: 1_000, seq: 0, speakerLabel: "Speaker A", startMs: 0, text: "hello" },
    { endMs: 2_500, seq: 1, speakerLabel: "Speaker B", startMs: 1_000, text: "world" },
  ]);
});

it("refuses a transcript request for an unknown or deleting meeting", async () => {
  const fixture = await createFixture();
  await expect(fixture.panel.meetingTranscript({
    meetingId: "11111111-1111-4111-8111-111111111111",
  })).rejects.toMatchObject({ code: "MEETING_NOT_FOUND" });
  await expect(fixture.panel.meetingTranscript({ meetingId: "not-a-uuid" }))
    .rejects.toMatchObject({ code: "INVALID_INPUT" });
});

it("bounds the list limit and honours cancellation", async () => {
  const fixture = await createFixture();
  await expect(fixture.panel.listMeetings({ limit: 0 })).rejects.toMatchObject({ code: "INVALID_INPUT" });
  await expect(fixture.panel.listMeetings({ limit: 10_000 })).rejects.toMatchObject({ code: "INVALID_INPUT" });
  const controller = new AbortController();
  controller.abort();
  await expect(fixture.panel.listMeetings({}, controller.signal)).rejects.toMatchObject({ code: "INVALID_INPUT" });
});
