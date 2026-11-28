import { afterEach, expect, it } from "vitest";

import { ManagedAudioError } from "../../src/audio/managed-audio-error.js";
import { MeetingRepositoryError } from "../../src/storage/meeting-repository.js";
import { openMeetingDatabase } from "../../src/storage/database.js";
import { join } from "node:path";
import {
  TestAudioStore,
  createMeetingApplicationHarness,
  type MeetingApplicationHarness,
  type TestAudioBehavior,
} from "../helpers/meeting-application-fixture.js";
import { commitMeeting, meetingId } from "../helpers/meeting-repository-fixture.js";

const MEETING_ID = meetingId(1);

const harnesses: MeetingApplicationHarness[] = [];

async function harness(behavior: TestAudioBehavior = {}): Promise<MeetingApplicationHarness> {
  const value = await createMeetingApplicationHarness({
    audio: new TestAudioStore({ storedAudioBytes: 8_192, ...behavior }),
  });
  harnesses.push(value);
  commitMeeting(value.repository, 1, { texts: ["first", "second"] });
  return value;
}

afterEach(async () => {
  for (const value of harnesses.splice(0)) await value.dispose();
});

function audioStore(value: MeetingApplicationHarness): TestAudioStore {
  return value.audio;
}

it("reports the measured audio of a stored meeting without ever exposing a path", async () => {
  const value = await harness();
  const audio = await value.application.storedMeetingAudio(MEETING_ID);
  expect(audio).toEqual({ present: true, removable: true, sizeBytes: 8_192 });
  expect(Object.keys(audio).sort()).toEqual(["present", "removable", "sizeBytes"]);
  expect(audioStore(value).inspected).toEqual([MEETING_ID]);
});

it("reports a meeting without audio as absent and not removable", async () => {
  const value = await harness({ storedAudioBytes: 0 });
  expect(await value.application.storedMeetingAudio(MEETING_ID))
    .toEqual({ present: false, removable: false, sizeBytes: 0 });
});

it("refuses to delete audio without an explicit confirmation", async () => {
  const value = await harness();
  await expect(value.application.deleteMeetingAudio({
    confirm: false, meetingId: MEETING_ID,
  })).rejects.toMatchObject({ code: "CONFIRMATION_REQUIRED" });
  expect(audioStore(value).removed).toEqual([]);
  const database = openMeetingDatabase(join(value.root, "meetings.sqlite3"));
  try {
    expect(database.prepare("SELECT audio_deleted_at_ms FROM meetings").get())
      .toEqual({ audio_deleted_at_ms: null });
  } finally {
    database.close();
  }
});

it("deletes audio irreversibly and keeps the meeting, transcript and names", async () => {
  const value = await harness();
  const before = value.repository.getMeeting(MEETING_ID);
  expect(before?.audioDeletedAtMs).toBeNull();

  const result = await value.application.deleteMeetingAudio({ confirm: true, meetingId: MEETING_ID });
  expect(result).toEqual({ freedBytes: 1_024, meetingId: MEETING_ID });
  expect(audioStore(value).removed).toEqual([MEETING_ID]);

  const after = value.application.getMeetingRecord(MEETING_ID);
  expect(after.audioDeletedAtMs).toBeGreaterThan(0);
  expect(after.status).toBe(before?.status);
  expect(after.transcriptVersion).toBe(before?.transcriptVersion);
  expect(after.committedStatus).toBe(before?.committedStatus);
  expect(value.repository.getCommittedTranscriptSnapshot(MEETING_ID).segments.length)
    .toBeGreaterThan(0);
  expect(await value.application.storedMeetingAudio(MEETING_ID))
    .toEqual({ present: false, removable: false, sizeBytes: 0 });
  // The meeting is still listed and still deletable as a whole.
  expect(value.application.getMeetingPage({ meetingId: MEETING_ID }).meeting.meetingId).toBe(MEETING_ID);
});

it("treats a second deletion as nothing left to delete", async () => {
  const value = await harness();
  await value.application.deleteMeetingAudio({ confirm: true, meetingId: MEETING_ID });
  await expect(value.application.deleteMeetingAudio({ confirm: true, meetingId: MEETING_ID }))
    .rejects.toMatchObject({ code: "AUDIO_NOT_FOUND" });
  expect(audioStore(value).removed).toEqual([MEETING_ID]);
});

it("records the removal before the bytes go, so an interrupted delete is recoverable", async () => {
  const value = await harness({
    removeAudioError: new ManagedAudioError("STORAGE_FAILURE", "injected unlink failure"),
  });
  await expect(value.application.deleteMeetingAudio({ confirm: true, meetingId: MEETING_ID }))
    .rejects.toMatchObject({ code: "STORAGE_FAILURE" });
  // The row already says the audio is gone; the leftover files stay invisible and
  // a retry is what frees them.
  expect(value.repository.getMeeting(MEETING_ID)?.audioDeletedAtMs).not.toBeNull();
  expect(await value.application.storedMeetingAudio(MEETING_ID))
    .toEqual({ present: false, removable: false, sizeBytes: 0 });
});

it("fails retranscription with one stable code once the audio is gone", async () => {
  const value = await harness();
  await value.application.deleteMeetingAudio({ confirm: true, meetingId: MEETING_ID });
  const errors: unknown[] = [];
  for (const expectedVersion of [1, 1]) {
    errors.push(await value.application.startRetranscription({
      expectedVersion, meetingId: MEETING_ID,
    }).catch((error: unknown) => error));
  }
  for (const error of errors) {
    expect(error).toBeInstanceOf(MeetingRepositoryError);
    expect((error as MeetingRepositoryError).code).toBe("AUDIO_DELETED");
  }
  // It is the audio reason that wins, not a stale version or a missing source.
  expect((errors[0] as Error).message).toContain("Audio for this meeting was deleted");
  expect(audioStore(value).asserted).toEqual([]);
});

it("reports the audio reason rather than a missing managed source", async () => {
  const value = await harness({
    assertSourceError: new ManagedAudioError("INVALID_PATH", "managed source is gone"),
  });
  await value.application.deleteMeetingAudio({ confirm: true, meetingId: MEETING_ID });
  await expect(value.application.startRetranscription({ expectedVersion: 1, meetingId: MEETING_ID }))
    .rejects.toMatchObject({ code: "AUDIO_DELETED" });
});

it("still reports a version conflict before the audio reason", async () => {
  const value = await harness();
  await value.application.deleteMeetingAudio({ confirm: true, meetingId: MEETING_ID });
  await expect(value.application.startRetranscription({ expectedVersion: 7, meetingId: MEETING_ID }))
    .rejects.toMatchObject({ code: "TRANSCRIPT_VERSION_CONFLICT" });
});

it("refuses to delete the audio of an unknown meeting", async () => {
  const value = await harness();
  await expect(value.application.deleteMeetingAudio({
    confirm: true, meetingId: "11111111-1111-4111-8111-111111111111",
  })).rejects.toMatchObject({ code: "MEETING_NOT_FOUND" });
});
