import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";

import { afterEach, expect, it } from "vitest";

import { createStoredMeetingSync, storedTranscriptPath } from "../../src/application/stored-meeting-sync.js";
import { openMeetingDatabase } from "../../src/storage/database.js";
import { openMeetingRepository, type MeetingRepository } from "../../src/storage/meeting-repository.js";

const LIVE_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const GONE_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const RUN_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

interface Fixture {
  readonly bundle: string;
  readonly database: DatabaseSync;
  readonly meetings: MeetingRepository;
  readonly sync: ReturnType<typeof createStoredMeetingSync>;
}

const roots: string[] = [];
const databases: DatabaseSync[] = [];
const repositories: MeetingRepository[] = [];

async function createFixture(): Promise<Fixture> {
  const root = await mkdtemp(join(tmpdir(), "dsh-asr-sync-"));
  roots.push(root);
  const filename = join(root, "meetings.sqlite3");
  const meetings = openMeetingRepository(filename);
  repositories.push(meetings);
  meetings.createImport({
    meetingId: LIVE_ID,
    title: "Weekly sync",
    sourceName: "weekly.wav",
    sourceFormat: "wav",
    sourceSizeBytes: 1_024,
    runId: RUN_ID,
    nowMs: 1_000,
  });
  meetings.commitTranscript({
    meetingId: LIVE_ID,
    runId: RUN_ID,
    baseVersion: 0,
    resultStatus: "completed",
    resultReason: null,
    durationMs: 5_000,
    engineFingerprint: "a".repeat(64),
    segments: [{ seq: 0, startMs: 0, endMs: 1_000, speakerLabel: "Speaker A", text: "hello" }],
    nowMs: 2_000,
  });
  const database = openMeetingDatabase(filename);
  databases.push(database);
  const bundle = join(root, "bundle");
  await mkdir(join(bundle, "transcripts"), { recursive: true });
  await writeFile(join(bundle, storedTranscriptPath(LIVE_ID)), "# Weekly sync\n", "utf8");
  await writeFile(join(bundle, storedTranscriptPath(GONE_ID)), "# Deleted meeting\n", "utf8");
  // A note a person wrote by hand must never be pruned.
  await writeFile(join(bundle, "transcripts", "retro-note.md"), "# Retro\n", "utf8");
  await mkdir(join(bundle, "concepts"), { recursive: true });
  await writeFile(join(bundle, "concepts", `${GONE_ID}.md`), "# Concept with the same name\n", "utf8");
  return {
    bundle,
    database,
    meetings,
    sync: createStoredMeetingSync({
      database: () => database,
      bundle: { directory: bundle, hasArtifact: async () => true },
    }),
  };
}

afterEach(async () => {
  for (const repository of repositories.splice(0)) repository.close();
  for (const database of databases.splice(0)) database.close();
  for (const root of roots.splice(0)) await rm(root, { force: true, recursive: true });
});

it("reports the orphaned transcript without touching the bundle", async () => {
  const fixture = await createFixture();
  expect(await fixture.sync.sync({})).toEqual({ kept: 2, removed: 1 });
  expect((await readdir(join(fixture.bundle, "transcripts"))).sort())
    .toEqual([`${GONE_ID}.md`, "retro-note.md", `${LIVE_ID}.md`].sort());
});

it("removes only the transcript of a meeting that is gone", async () => {
  const fixture = await createFixture();
  expect(await fixture.sync.sync({ apply: true })).toEqual({ kept: 2, removed: 1 });
  const remaining = await readdir(join(fixture.bundle, "transcripts"));
  expect(remaining.sort()).toEqual(["retro-note.md", `${LIVE_ID}.md`].sort());
  // The same meeting id under another folder is a different artifact.
  expect(await readdir(join(fixture.bundle, "concepts"))).toEqual([`${GONE_ID}.md`]);
  // Idempotent: a second apply finds nothing stale.
  expect(await fixture.sync.sync({ apply: true })).toEqual({ kept: 2, removed: 0 });
});

it("does nothing when ingestion is switched off", async () => {
  const fixture = await createFixture();
  const sync = createStoredMeetingSync({
    database: () => fixture.database,
    bundle: { directory: null, hasArtifact: async () => true },
  });
  expect(await sync.sync({ apply: true })).toEqual({ kept: 0, removed: 0 });
  expect(await readdir(join(fixture.bundle, "transcripts"))).toHaveLength(3);
});

it("does nothing when the bundle has no transcripts folder yet", async () => {
  const fixture = await createFixture();
  const sync = createStoredMeetingSync({
    database: () => fixture.database,
    bundle: { directory: join(fixture.bundle, "empty-bundle"), hasArtifact: async () => true },
  });
  expect(await sync.sync({})).toEqual({ kept: 0, removed: 0 });
});

it("keeps a file the bundle refuses to delete", async () => {
  const fixture = await createFixture();
  const sync = createStoredMeetingSync({
    database: () => fixture.database,
    bundle: { directory: fixture.bundle, hasArtifact: async () => false },
  });
  expect(await sync.sync({ apply: true })).toEqual({ kept: 3, removed: 0 });
});
