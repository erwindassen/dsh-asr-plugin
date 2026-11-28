import { expect, it, vi } from "vitest";

import type { MeetingApplication } from "../../src/application/meeting-application.js";
import {
  registerRecordingHostRpc,
  type OkfIngestionPort,
  type RecordingRpcConnection,
  type StoredMeetingAudioPort,
  type StoredMeetingsPort,
} from "../../src/recording/host-rpc.js";

const MEETING = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";

const entry = {
  meeting_id: MEETING,
  title: "产品周会",
  started_at: "2026-11-28T09:00:00.000Z",
  duration_ms: 600_000,
  transcript_version: 3,
  status: "completed",
  ingested_transcript_version: 2,
  transcribing: false,
  recording: false,
  audio: { present: true, size_bytes: 4096, removable: true },
  ingestion: {
    state: "succeeded",
    transcript_version: 2,
    error_code: null,
    started_at_ms: 1_788_000_000_000,
    finished_at_ms: 1_788_000_010_000,
  },
} as const;

const ingest = {
  job_id: "job-1",
  state: "running",
  transcript_version: 3,
  error_code: null,
  message: null,
  started_at_ms: 1_788_000_000_000,
} as const;

/** Build the handler with the new ports and nothing else configured. */
function handler(ports: {
  readonly meetings?: StoredMeetingsPort;
  readonly audio?: StoredMeetingAudioPort;
  readonly ingestion?: OkfIngestionPort;
} = {}) {
  let handle: Parameters<RecordingRpcConnection["rpc"]["handle"]>[1] | undefined;
  const connection: RecordingRpcConnection = {
    rpc: { handle: vi.fn((_channel, value) => { handle = value; return async () => undefined; }) },
  };
  registerRecordingHostRpc(
    connection,
    {} as unknown as MeetingApplication,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    ports.meetings,
    ports.audio,
    ports.ingestion,
  );
  if (handle === undefined) throw new Error("handler missing");
  return (endpoint: string, payload: unknown) => handle!(endpoint, payload, new AbortController().signal);
}

function meetingsPort(overrides: Partial<StoredMeetingsPort> = {}): StoredMeetingsPort {
  return {
    list: vi.fn(async () => [entry]),
    transcript: vi.fn(async () => ({
      meeting_id: MEETING,
      title: entry.title,
      transcript_version: 1,
      duration_ms: 600_000,
      started_at: entry.started_at,
      audio: entry.audio,
      ingestion: entry.ingestion,
      segments: [{ seq: 0, startMs: 0, endMs: 1_000, speakerLabel: null, text: "草稿" }],
    })),
    sync: vi.fn(async () => ({ removed: 2, kept: 7 })),
    ...overrides,
  };
}

it("lists meetings with the default page size and rejects an out-of-range limit", async () => {
  const meetings = meetingsPort();
  const call = handler({ meetings });
  const listed = await call("meetings/list", {});
  expect(listed).toMatchObject({ ok: true, value: { items: [{ meeting_id: MEETING }] } });
  expect(meetings.list).toHaveBeenCalledWith(200, expect.any(AbortSignal));

  await call("meetings/list", { limit: 7 });
  expect(meetings.list).toHaveBeenLastCalledWith(7, expect.any(AbortSignal));

  for (const limit of [0, 501, 1.5, "7"]) {
    await expect(call("meetings/list", { limit })).resolves.toMatchObject({
      ok: false, error: { message: "ENGINE_FAILURE" },
    });
  }
});

it("reads one transcript and refuses to answer for another meeting", async () => {
  const call = handler({ meetings: meetingsPort() });
  await expect(call("meetings/transcript", { meeting_id: MEETING })).resolves.toMatchObject({
    ok: true,
    value: { meeting_id: MEETING, segments: [{ text: "草稿" }] },
  });

  const wrong = meetingsPort({
    transcript: vi.fn(async () => ({
      meeting_id: OTHER,
      title: "别的会",
      transcript_version: 0,
      duration_ms: null,
      started_at: null,
      audio: { present: false, size_bytes: 0, removable: false },
      ingestion: {
        state: "idle" as const, transcript_version: null, error_code: null, started_at_ms: null, finished_at_ms: null,
      },
      segments: [],
    })),
  });
  // A port that answers about a different meeting is a contract breach, not data.
  await expect(handler({ meetings: wrong })("meetings/transcript", { meeting_id: MEETING })).resolves.toMatchObject({
    ok: false, error: { message: "ENGINE_FAILURE" },
  });
});

it("syncs with and without applying, and validates the counters", async () => {
  const meetings = meetingsPort();
  const call = handler({ meetings });
  await expect(call("meetings/sync", {})).resolves.toEqual({ ok: true, value: { removed: 2, kept: 7 } });
  expect(meetings.sync).toHaveBeenLastCalledWith(false, expect.any(AbortSignal));
  await call("meetings/sync", { apply: true });
  expect(meetings.sync).toHaveBeenLastCalledWith(true, expect.any(AbortSignal));

  // A non-boolean `apply` never reaches the port.
  await expect(call("meetings/sync", { apply: "yes" })).resolves.toMatchObject({ ok: false });
  expect(meetings.sync).toHaveBeenCalledTimes(2);

  const negative = meetingsPort({ sync: vi.fn(async () => ({ removed: -1, kept: 0 })) });
  await expect(handler({ meetings: negative })("meetings/sync", {})).resolves.toMatchObject({
    ok: false, error: { message: "ENGINE_FAILURE" },
  });
});

it("reveals audio only for a valid meeting id and reports a declined shell", async () => {
  const audio: StoredMeetingAudioPort = { reveal: vi.fn(async () => true), delete: vi.fn(async () => ({ freedBytes: 0 })) };
  const call = handler({ audio });
  await expect(call("meetings/audio/reveal", { meeting_id: MEETING })).resolves.toEqual({ ok: true, value: MEETING });
  await expect(call("meetings/audio/reveal", { meeting_id: "not-a-meeting" })).resolves.toMatchObject({
    ok: false, error: { message: "ENGINE_FAILURE" },
  });

  const declined = handler({ audio: { ...audio, reveal: vi.fn(async () => false) } });
  await expect(declined("meetings/audio/reveal", { meeting_id: MEETING })).resolves.toEqual({ ok: true, value: null });
});

it("deletes audio only against an explicit confirmation", async () => {
  const audio: StoredMeetingAudioPort = { reveal: vi.fn(async () => true), delete: vi.fn(async () => ({ freedBytes: 4096 })) };
  const call = handler({ audio });
  await expect(call("meetings/audio/delete", { meeting_id: MEETING, confirm: true })).resolves.toEqual({
    ok: true, value: { meeting_id: MEETING, freed_bytes: 4096 },
  });
  expect(audio.delete).toHaveBeenCalledWith(MEETING, expect.any(AbortSignal));

  for (const payload of [{ meeting_id: MEETING }, { meeting_id: MEETING, confirm: false }, { meeting_id: MEETING, confirm: "yes" }]) {
    await expect(call("meetings/audio/delete", payload)).resolves.toMatchObject({
      ok: false, error: { message: "ENGINE_FAILURE" },
    });
  }
  expect(audio.delete).toHaveBeenCalledTimes(1);
});

it("starts an ingestion and reports its status, defaulting force to false", async () => {
  const ingestion: OkfIngestionPort = {
    ingest: vi.fn(async () => ingest),
    status: vi.fn(async () => ({ ...ingest, state: "idle" as const, job_id: null })),
  };
  const call = handler({ ingestion });
  await expect(call("okf/ingest", { meeting_id: MEETING })).resolves.toEqual({ ok: true, value: ingest });
  expect(ingestion.ingest).toHaveBeenCalledWith(MEETING, false, expect.any(AbortSignal));
  await call("okf/ingest", { meeting_id: MEETING, force: true });
  expect(ingestion.ingest).toHaveBeenLastCalledWith(MEETING, true, expect.any(AbortSignal));

  await expect(call("okf/ingest/status", { meeting_id: MEETING })).resolves.toMatchObject({
    ok: true, value: { state: "idle", job_id: null },
  });
  expect(ingestion.status).toHaveBeenCalledWith(MEETING, expect.any(AbortSignal));

  await expect(call("okf/ingest", { meeting_id: MEETING, force: "yes" })).resolves.toMatchObject({
    ok: false, error: { message: "ENGINE_FAILURE" },
  });
});

it("validates port output as strictly as request input", async () => {
  const broken = meetingsPort({
    list: vi.fn(async () => [{ ...entry, status: "archived" }] as never),
  });
  await expect(handler({ meetings: broken })("meetings/list", {})).resolves.toMatchObject({
    ok: false, error: { message: "ENGINE_FAILURE" },
  });

  const badIngest = handler({
    ingestion: {
      ingest: vi.fn(async () => ({ ...ingest, state: "queued" } as never)),
      status: vi.fn(async () => ingest),
    },
  });
  await expect(badIngest("okf/ingest", { meeting_id: MEETING })).resolves.toMatchObject({
    ok: false, error: { message: "ENGINE_FAILURE" },
  });
});

it("keeps the new endpoints unknown while their ports are absent", async () => {
  const call = handler();
  for (const endpoint of ["meetings/list", "meetings/transcript", "meetings/sync", "meetings/audio/reveal",
    "meetings/audio/delete", "okf/ingest", "okf/ingest/status"]) {
    await expect(call(endpoint, { meeting_id: MEETING })).resolves.toMatchObject({
      ok: false, error: { message: "ENGINE_FAILURE" },
    });
  }
});
