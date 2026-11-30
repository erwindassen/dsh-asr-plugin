import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { afterEach, expect, it } from "vitest";

import { openMeetingRepository } from "../../src/storage/meeting-repository.js";
import {
  MIGRATE_SCHEMA_V8_TO_V9_SQL,
  SCHEMA_V6_SQL,
  SCHEMA_V9_SQL,
} from "../../src/storage/schema.js";

const MEETING_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const roots: string[] = [];
const databases: DatabaseSync[] = [];

afterEach(async () => {
  for (const database of databases.splice(0)) database.close();
  for (const root of roots.splice(0)) await rm(root, { force: true, recursive: true });
});

async function temporaryFile(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "dsh-asr-audio-retention-"));
  roots.push(root);
  return join(root, "meetings.sqlite3");
}

function open(filename: string): DatabaseSync {
  const database = new DatabaseSync(filename);
  databases.push(database);
  return database;
}

it("gives a fresh database the audio-retention column at version nine", async () => {
  const filename = await temporaryFile();
  const database = open(filename);
  database.exec(SCHEMA_V9_SQL);
  const columns = database.prepare("PRAGMA table_info(meetings)").all() as { name: string }[];
  expect(columns.map((column) => column.name)).toContain("audio_deleted_at_ms");
  expect(database.prepare("PRAGMA user_version").get()).toEqual({ user_version: 9 });
});

it("adds the column to an existing database without touching its rows", async () => {
  const filename = await temporaryFile();
  const database = open(filename);
  database.exec(SCHEMA_V6_SQL);
  database.prepare(`INSERT INTO meetings (
    meeting_id, origin, title, source_name, source_format, source_size_bytes,
    duration_ms, status, committed_status, transcript_version, engine_fingerprint,
    created_at_ms, updated_at_ms)
    VALUES (?, 'import', 'kept', 'kept.wav', 'wav', 2048, 1000,
      'completed', 'completed', 1, ?, 5000, 6000)`).run(MEETING_ID, "a".repeat(64));

  // Simulate the state a sibling migration leaves behind at v8.
  database.exec("PRAGMA user_version = 8");
  database.exec(MIGRATE_SCHEMA_V8_TO_V9_SQL);

  expect(database.prepare("PRAGMA user_version").get()).toEqual({ user_version: 9 });
  expect(database.prepare("SELECT meeting_id, audio_deleted_at_ms FROM meetings").get())
    .toEqual({ audio_deleted_at_ms: null, meeting_id: MEETING_ID });
});

it("refuses a removal time that predates the meeting or is not positive", async () => {
  const filename = await temporaryFile();
  const database = open(filename);
  database.exec(SCHEMA_V9_SQL);
  database.prepare(`INSERT INTO meetings (
    meeting_id, origin, title, source_name, source_format, source_size_bytes,
    duration_ms, status, committed_status, transcript_version, engine_fingerprint,
    created_at_ms, updated_at_ms)
    VALUES (?, 'import', 'kept', 'kept.wav', 'wav', 2048, 1000,
      'completed', 'completed', 1, ?, 5000, 6000)`).run(MEETING_ID, "a".repeat(64));
  const update = database.prepare("UPDATE meetings SET audio_deleted_at_ms = ?");
  for (const bad of [0, -1, 4_999]) {
    expect(() => update.run(bad)).toThrow(/CHECK constraint failed/u);
  }
  update.run(5_000);
  expect(database.prepare("SELECT audio_deleted_at_ms FROM meetings").get())
    .toEqual({ audio_deleted_at_ms: 5_000 });
});

it("records the removal once and reports success for a repeat", async () => {
  const filename = await temporaryFile();
  const repository = openMeetingRepository(filename);
  try {
    repository.createImport({
      meetingId: MEETING_ID,
      title: "kept",
      sourceName: "kept.wav",
      sourceFormat: "wav",
      sourceSizeBytes: 2_048,
      runId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      nowMs: 1_000,
    });
    // A pending import is still running; nothing may be freed while it is.
    expect(() => repository.recordAudioDeletion({ meetingId: MEETING_ID, nowMs: 2_000 }))
      .toThrow(expect.objectContaining({ code: "INVALID_MEETING_STATE" }));
    repository.commitTranscript({
      meetingId: MEETING_ID,
      runId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      baseVersion: 0,
      resultStatus: "completed",
      resultReason: null,
      durationMs: 1_000,
      engineFingerprint: "a".repeat(64),
      segments: [{ seq: 0, startMs: 0, endMs: 1_000, speakerLabel: "Speaker A", text: "kept" }],
      nowMs: 1_500,
    });
    const first = repository.recordAudioDeletion({ meetingId: MEETING_ID, nowMs: 2_000 });
    expect(first.audioDeletedAtMs).toBe(2_000);
    // Idempotent, and the earlier timestamp is kept rather than moved.
    expect(repository.recordAudioDeletion({ meetingId: MEETING_ID, nowMs: 3_000 }).audioDeletedAtMs)
      .toBe(2_000);
    expect(repository.listAudioRemovalCandidates(10)).toEqual([]);
  } finally {
    repository.close();
  }
});
