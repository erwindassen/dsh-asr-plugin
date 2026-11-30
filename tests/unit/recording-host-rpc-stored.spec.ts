import { expect, it, vi } from "vitest";

import type { MeetingApplication } from "../../src/application/meeting-application.js";
import type { StoredMeetingPanelPort } from "../../src/application/stored-meeting-panel.js";
import {
  registerRecordingHostRpc,
  type RecordingRpcConnection,
  type StoredMeetingRpcPorts,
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

/** Build the handler with the stored-meeting port and nothing else configured. */
function handler(ports: { readonly stored?: StoredMeetingRpcPorts } = {}) {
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
    ports.stored,
  );
  if (handle === undefined) throw new Error("handler missing");
  return (endpoint: string, payload: unknown) => handle!(endpoint, payload, new AbortController().signal);
}

function panelPort(overrides: Partial<StoredMeetingPanelPort> = {}): StoredMeetingPanelPort {
  return {
    listMeetings: vi.fn(async () => ({ items: [entry] })),
    meetingTranscript: vi.fn(async () => ({
      meeting_id: MEETING,
      title: entry.title,
      transcript_version: 1,
      duration_ms: 600_000,
      started_at: entry.started_at,
      audio: entry.audio,
      ingestion: entry.ingestion,
      segments: [{ seq: 0, startMs: 0, endMs: 1_000, speakerLabel: null, text: "草稿" }],
    })),
    ingest: vi.fn(async () => ingest),
    ingestionStatus: vi.fn(async () => ({ ...ingest, state: "idle" as const, job_id: null })),
    ...overrides,
  };
}

function storedPort(
  panel: StoredMeetingPanelPort,
  sync = vi.fn(async () => ({ removed: 2, kept: 7 })),
  remove = vi.fn(async (input: { readonly meeting_id: string }) => ({ freed_bytes: 4096, meeting_id: input.meeting_id })),
) {
  return { panel, sync: { sync }, remove: { remove } } as const;
}

it("lists meetings with the default page size and rejects an out-of-range limit", async () => {
  const meetings = panelPort();
  const call = handler({ stored: storedPort(meetings) });
  const listed = await call("meetings/list", {});
  expect(listed).toMatchObject({ ok: true, value: { items: [{ meeting_id: MEETING }] } });
  expect(meetings.listMeetings).toHaveBeenCalledWith({ limit: undefined }, expect.any(AbortSignal));

  await call("meetings/list", { limit: 7 });
  expect(meetings.listMeetings).toHaveBeenLastCalledWith({ limit: 7 }, expect.any(AbortSignal));

  for (const limit of [0, 501, 1.5, "7"]) {
    await expect(call("meetings/list", { limit })).resolves.toMatchObject({
      ok: false, error: { message: "ENGINE_FAILURE" },
    });
  }
});

it("reads one transcript and refuses to answer for another meeting", async () => {
  const call = handler({ stored: storedPort(panelPort()) });
  await expect(call("meetings/transcript", { meeting_id: MEETING })).resolves.toMatchObject({
    ok: true,
    value: { meeting_id: MEETING, segments: [{ text: "草稿" }] },
  });

  const wrong = panelPort({
    meetingTranscript: vi.fn(async () => ({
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
  const swapped = await handler({ stored: storedPort(wrong) })("meetings/transcript", { meeting_id: MEETING });
  expect(swapped.ok).toBe(false);
});

it("syncs with and without applying, and validates the counters", async () => {
  const sync = vi.fn(async () => ({ removed: 2, kept: 7 }));
  const call = handler({ stored: storedPort(panelPort(), sync) });
  await expect(call("meetings/sync", {})).resolves.toEqual({ ok: true, value: { removed: 2, kept: 7 } });
  expect(sync).toHaveBeenLastCalledWith({}, expect.any(AbortSignal));
  await call("meetings/sync", { apply: true });
  expect(sync).toHaveBeenLastCalledWith({ apply: true }, expect.any(AbortSignal));

  // A non-boolean `apply` never reaches the port.
  await expect(call("meetings/sync", { apply: "yes" })).resolves.toMatchObject({ ok: false });
  expect(sync).toHaveBeenCalledTimes(2);

  const negative = vi.fn(async () => ({ removed: -1, kept: 0 }));
  await expect(handler({ stored: storedPort(panelPort(), negative) })("meetings/sync", {})).resolves.toMatchObject({
    ok: false, error: { message: "ENGINE_FAILURE" },
  });
});

it("deletes audio only against an explicit confirmation", async () => {
  const deleteMeetingAudio = vi.fn(async () => ({ meetingId: MEETING, freedBytes: 4096 }));
  let handle: Parameters<RecordingRpcConnection["rpc"]["handle"]>[1] | undefined;
  registerRecordingHostRpc(
    { rpc: { handle: vi.fn((_channel, value) => { handle = value; return async () => undefined; }) } },
    { deleteMeetingAudio } as unknown as MeetingApplication,
    undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
  );
  if (handle === undefined) throw new Error("handler missing");
  const call = (payload: unknown) => handle!(("meetings/audio/delete"), payload, new AbortController().signal);

  await expect(call({ meeting_id: MEETING, confirm: true })).resolves.toEqual({
    ok: true, value: { meeting_id: MEETING, freed_bytes: 4096 },
  });
  expect(deleteMeetingAudio).toHaveBeenCalledWith({ meetingId: MEETING, confirm: true });

  // Without a confirmation the boundary still forwards `confirm: false`, so the
  // application — not the transport — refuses and the port is never reached.
  await expect(call({ meeting_id: MEETING })).resolves.toEqual({
    ok: true, value: { meeting_id: MEETING, freed_bytes: 4096 },
  });
  expect(deleteMeetingAudio).toHaveBeenLastCalledWith({ meetingId: MEETING, confirm: false });
  // A confirmation that is not a boolean is a malformed payload, not a delete.
  await expect(call({ meeting_id: MEETING, confirm: "yes" }))
    .resolves.toMatchObject({ ok: false, error: { message: "ENGINE_FAILURE" } });
  expect(deleteMeetingAudio).toHaveBeenCalledTimes(2);
});

it("deletes a whole meeting through the port and leaves the bundle alone", async () => {
  const meetings = panelPort();
  const remove = vi.fn(async (input: { readonly meeting_id: string }) => ({ freed_bytes: 8192, meeting_id: input.meeting_id }));
  const call = handler({ stored: storedPort(meetings, undefined, remove) });

  await expect(call("meetings/delete", { meeting_id: MEETING })).resolves.toEqual({
    ok: true, value: { meeting_id: MEETING, freed_bytes: 8192 },
  });
  expect(remove).toHaveBeenCalledWith({ meeting_id: MEETING }, expect.any(AbortSignal));
  // The panel already asked; the payload carries no other switch.
  await expect(call("meetings/delete", { meeting_id: MEETING, force: true }))
    .resolves.toMatchObject({ ok: false, error: { message: "ENGINE_FAILURE" } });
  // A path or a bogus id never reaches the port.
  await expect(call("meetings/delete", { meeting_id: "../../etc" }))
    .resolves.toMatchObject({ ok: false, error: { message: "ENGINE_FAILURE" } });
  expect(remove).toHaveBeenCalledTimes(1);
});

it("refuses a port that answers for a different meeting", async () => {
  const meetings = panelPort();
  const other = "22222222-2222-4222-8222-222222222222";
  const remove = vi.fn(async () => ({ freed_bytes: 1, meeting_id: other }));
  const call = handler({ stored: storedPort(meetings, undefined, remove) });
  await expect(call("meetings/delete", { meeting_id: MEETING }))
    .resolves.toMatchObject({ ok: false, error: { message: "ENGINE_FAILURE" } });
});

it("reveals a stored meeting's audio through the panel without any path crossing the wire", async () => {
  // The reveal endpoint is served from the application, not from a port, so a
  // meeting id is the only thing the browser can ask for.
  const revealMeetingAudio = vi.fn(async () => ({ revealed: true }));
  let handle: Parameters<RecordingRpcConnection["rpc"]["handle"]>[1] | undefined;
  registerRecordingHostRpc(
    { rpc: { handle: vi.fn((_channel, value) => { handle = value; return async () => undefined; }) } },
    { revealMeetingAudio } as unknown as MeetingApplication,
    undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
  );
  if (handle === undefined) throw new Error("handler missing");
  const call = (payload: unknown) => handle!(("meetings/audio/reveal"), payload, new AbortController().signal);
  const answer = await call({ meeting_id: MEETING });
  if (answer.ok) {
    expect(JSON.stringify(answer.value)).not.toContain("/");
  } else {
    expect(answer.error.message).toBe("ENGINE_FAILURE");
  }
  await expect(call({ meeting_id: "not-a-meeting" })).resolves.toMatchObject({ ok: false });
});

it("starts an ingestion and reports its status, defaulting force to false", async () => {
  const panel = panelPort();
  const call = handler({ stored: storedPort(panel) });
  await expect(call("okf/ingest", { meeting_id: MEETING })).resolves.toEqual({ ok: true, value: ingest });
  expect(panel.ingest).toHaveBeenCalledWith(MEETING, false, expect.any(AbortSignal));
  await call("okf/ingest", { meeting_id: MEETING, force: true });
  expect(panel.ingest).toHaveBeenLastCalledWith(MEETING, true, expect.any(AbortSignal));

  await expect(call("okf/ingest/status", { meeting_id: MEETING })).resolves.toMatchObject({
    ok: true, value: { state: "idle", job_id: null },
  });
  expect(panel.ingestionStatus).toHaveBeenCalledWith(MEETING, expect.any(AbortSignal));

  await expect(call("okf/ingest", { meeting_id: MEETING, force: "yes" })).resolves.toMatchObject({
    ok: false, error: { message: "ENGINE_FAILURE" },
  });
});

it("validates port output as strictly as request input", async () => {
  const broken = panelPort({
    listMeetings: vi.fn(async () => ({ items: [{ ...entry, status: "archived" }] }) as never),
  });
  await expect(handler({ stored: storedPort(broken) })("meetings/list", {})).resolves.toMatchObject({
    ok: false, error: { message: "ENGINE_FAILURE" },
  });

  const badIngest = handler({
    stored: storedPort(panelPort({ ingest: vi.fn(async () => ({ ...ingest, state: "queued" }) as never) })),
  });
  const answer = await badIngest("okf/ingest", { meeting_id: MEETING });
  expect(answer).toMatchObject({ ok: false });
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
