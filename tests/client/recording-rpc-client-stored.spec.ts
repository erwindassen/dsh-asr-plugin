import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ClientConnectionRpc } from "@deepseek-ai/dsh-client-connection/client";

import { RecordingRpcClient } from "../../src/client/recording-rpc-client.js";
import type { RecordingEventSource } from "../../src/client/recording-events.js";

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
};

const ingest = {
  job_id: "job-1",
  state: "running",
  transcript_version: 3,
  error_code: null,
  message: null,
  started_at_ms: 1_788_000_000_000,
};

function rpc(value: unknown) {
  const call = vi.fn(async () => ({ ok: true as const, value }));
  return { call, client: new RecordingRpcClient({ call } as unknown as ClientConnectionRpc) };
}

const endpoint = (call: ReturnType<typeof rpc>["call"]): unknown =>
  (call.mock.calls.at(-1) as readonly unknown[] | undefined)?.[1];

/** A socket whose listeners a test fires by hand. */
function channel() {
  const listeners = new Map<string, ((event: { readonly data?: unknown }) => void)[]>();
  const state = { sent: [] as string[], closedAs: [] as number[] };
  const socket = {
    send: (data: string) => { state.sent.push(data); },
    close: (code?: number) => { state.closedAs.push(code ?? 0); },
    addEventListener: (event: string, listener: (value: { readonly data?: unknown }) => void) => {
      listeners.set(event, [...(listeners.get(event) ?? []), listener]);
    },
  };
  return {
    socket,
    state,
    fire: (event: string, payload: { readonly data?: unknown } = {}) => {
      for (const listener of listeners.get(event) ?? []) listener(payload);
    },
  };
}

function source(open: RecordingEventSource["openWebSocket"]) {
  const opened: string[] = [];
  const events: RecordingEventSource = {
    openWebSocket: (path) => { opened.push(path); return open(path); },
  };
  return { opened, events };
}

describe("stored meeting endpoints", () => {
  it("deletes one meeting and checks the answer is about that meeting", async () => {
    const { call, client } = rpc({ meeting_id: MEETING, freed_bytes: 8192 });
    await expect(client.deleteMeeting({ meeting_id: MEETING })).resolves.toEqual({
      freed_bytes: 8192, meeting_id: MEETING,
    });
    expect(endpoint(call)).toBe("dsh-asr-recording/meetings/delete");

    const other = rpc({ meeting_id: OTHER, freed_bytes: 1 });
    await expect(other.client.deleteMeeting({ meeting_id: MEETING })).rejects.toThrow(/INVALID_RESPONSE/);
  });

  it("lists meetings through the frozen endpoint", async () => {
    const { call, client } = rpc({ items: [entry] });
    await expect(client.listMeetings()).resolves.toMatchObject({ items: [{ meeting_id: MEETING }] });
    expect(call).toHaveBeenCalledWith("/api", "dsh-asr-recording/meetings/list", {}, undefined);
  });

  it("rejects a list row with an unknown field instead of showing it", async () => {
    const { client } = rpc({ items: [{ ...entry, process_id: 7 }] });
    await expect(client.listMeetings()).rejects.toThrow("INVALID_RESPONSE");
  });

  it("rejects an ingestion version newer than the transcript it describes", async () => {
    const { client } = rpc({
      items: [{ ...entry, ingestion: { ...entry.ingestion, transcript_version: 9 } }],
    });
    await expect(client.listMeetings()).rejects.toThrow("INVALID_RESPONSE");
  });

  it("never reports absent audio as removable, whatever the host claims", async () => {
    const { client } = rpc({
      items: [{ ...entry, audio: { present: false, size_bytes: 0, removable: true } }],
    });
    const listed = await client.listMeetings();
    expect(listed.items[0]?.audio).toEqual({ present: false, size_bytes: 0, removable: false });
  });

  it("rejects a list row whose audio size is not a count", async () => {
    const { client } = rpc({ items: [{ ...entry, audio: { ...entry.audio, size_bytes: -1 } }] });
    await expect(client.listMeetings()).rejects.toThrow("INVALID_RESPONSE");
  });

  it("reads one transcript and refuses a reply about another meeting", async () => {
    const transcript = {
      meeting_id: MEETING,
      title: "产品周会",
      transcript_version: 3,
      duration_ms: 600_000,
      started_at: entry.started_at,
      audio: entry.audio,
      ingestion: entry.ingestion,
      segments: [{ seq: 0, startMs: 0, endMs: 1_000, speakerLabel: null, text: "草稿" }],
    };
    const { call, client } = rpc(transcript);
    await expect(client.meetingTranscript({ meeting_id: MEETING })).resolves.toMatchObject({
      segments: [{ speakerLabel: null, text: "草稿" }],
    });
    expect(endpoint(call)).toBe("dsh-asr-recording/meetings/transcript");

    const { client: wrong } = rpc({ ...transcript, meeting_id: OTHER });
    await expect(wrong.meetingTranscript({ meeting_id: MEETING })).rejects.toThrow("INVALID_RESPONSE");
  });

  it("rejects transcript segments that are out of order", async () => {
    const { client } = rpc({
      meeting_id: MEETING,
      title: "产品周会",
      transcript_version: 1,
      duration_ms: null,
      started_at: null,
      audio: entry.audio,
      ingestion: entry.ingestion,
      segments: [
        { seq: 1, startMs: 0, endMs: 10, speakerLabel: null, text: "二" },
        { seq: 0, startMs: 10, endMs: 20, speakerLabel: null, text: "一" },
      ],
    });
    await expect(client.meetingTranscript({ meeting_id: MEETING })).rejects.toThrow("INVALID_RESPONSE");
  });

  it("maps a reveal to a boolean and rejects an echo for another meeting", async () => {
    const revealed = rpc(MEETING);
    await expect(revealed.client.revealMeetingAudio({ meeting_id: MEETING })).resolves.toBe(true);

    const declined = rpc(null);
    await expect(declined.client.revealMeetingAudio({ meeting_id: MEETING })).resolves.toBe(false);

    const mismatched = rpc(OTHER);
    await expect(mismatched.client.revealMeetingAudio({ meeting_id: MEETING })).rejects.toThrow("INVALID_RESPONSE");
  });

  it("never deletes audio without an explicit confirmation", async () => {
    const { call, client } = rpc({ meeting_id: MEETING, freed_bytes: 4096 });
    await expect(client.deleteMeetingAudio({ meeting_id: MEETING })).rejects.toThrow("CONFIRMATION_REQUIRED");
    expect(call).not.toHaveBeenCalled();

    await expect(client.deleteMeetingAudio({ meeting_id: MEETING, confirm: true })).resolves.toEqual({
      meeting_id: MEETING,
      freed_bytes: 4096,
    });
  });

  it("validates sync counters and the ingestion status recovery read", async () => {
    const sync = rpc({ removed: 2, kept: 7 });
    await expect(sync.client.syncMeetings({ apply: true })).resolves.toEqual({ removed: 2, kept: 7 });

    const status = rpc(ingest);
    const client = status.client;
    await expect(client.ingestionStatus(MEETING)).resolves.toEqual(ingest);
    expect(status.call).toHaveBeenCalledWith(
      "/api",
      "dsh-asr-recording/okf/ingest/status",
      { meeting_id: MEETING },
      undefined,
    );

    const broken = rpc({ ...ingest, state: "queued" });
    await expect(broken.client.ingestionStatus(MEETING)).rejects.toThrow("INVALID_RESPONSE");
  });

  it("rejects an ingestion reply whose finish precedes its start", async () => {
    const { client } = rpc({
      job_id: "job-1",
      state: "succeeded",
      transcript_version: 3,
      error_code: null,
      message: null,
      started_at_ms: 1_788_000_010_000,
    });
    await expect(client.ingestionStatus(MEETING)).resolves.toMatchObject({ state: "succeeded" });

    const impossible = rpc({
      job_id: null,
      state: "idle",
      transcript_version: null,
      error_code: null,
      message: null,
      started_at_ms: Number.NaN,
    });
    await expect(impossible.client.ingestionStatus(MEETING)).rejects.toThrow("INVALID_RESPONSE");
  });
});

describe("event subscription", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("delivers a validated event and opens the frozen channel path", () => {
    const socket = channel();
    const { opened, events } = source(() => socket.socket);
    const client = new RecordingRpcClient({ call: vi.fn() } as unknown as ClientConnectionRpc, events);
    const seen: unknown[] = [];
    const subscription = client.subscribeEvents(event => seen.push(event), () => undefined);

    expect(opened).toEqual(["/dsh-asr-recording/events"]);
    socket.fire("open");
    socket.fire("message", {
      data: `id: 4\ndata: ${JSON.stringify({ kind: "meetings/changed", reason: "ingested", meeting_id: MEETING })}\n\n`,
    });
    expect(seen).toEqual([{ kind: "meetings/changed", reason: "ingested", meeting_id: MEETING }]);
    subscription.unsubscribe();
  });

  it("drops the channel and polls when an event is malformed", () => {
    const socket = channel();
    const { events } = source(() => socket.socket);
    const client = new RecordingRpcClient({ call: vi.fn() } as unknown as ClientConnectionRpc, events);
    const seen: unknown[] = [];
    const poll = vi.fn();
    const subscription = client.subscribeEvents(event => seen.push(event), poll);

    socket.fire("open");
    poll.mockClear();
    socket.fire("message", { data: 'data: {"kind":"meetings/changed"}\n\n' });
    expect(seen).toEqual([]);
    expect(socket.state.closedAs).toContain(1002);
    // The panel is refreshed by polling instead of trusting the broken channel.
    expect(poll).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(4_000);
    expect(poll).toHaveBeenCalledTimes(2);
    subscription.unsubscribe();
  });

  it("polls while no event source is available", () => {
    const client = new RecordingRpcClient({ call: vi.fn() } as unknown as ClientConnectionRpc);
    const poll = vi.fn();
    const seen: unknown[] = [];
    const subscription = client.subscribeEvents(event => seen.push(event), poll);
    expect(poll).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(8_000);
    expect(poll).toHaveBeenCalledTimes(3);
    subscription.unsubscribe();
    vi.advanceTimersByTime(8_000);
    expect(poll).toHaveBeenCalledTimes(3);
    expect(seen).toEqual([]);
  });

  it("refetches once when the channel opens after falling back", () => {
    const sockets: ReturnType<typeof channel>[] = [];
    const { events } = source(() => {
      const next = channel();
      sockets.push(next);
      return next.socket;
    });
    const client = new RecordingRpcClient({ call: vi.fn() } as unknown as ClientConnectionRpc, events);
    const poll = vi.fn();
    const subscription = client.subscribeEvents(() => undefined, poll);

    // Never opens: the watchdog gives up and starts polling.
    vi.advanceTimersByTime(5_000);
    expect(poll).toHaveBeenCalled();
    sockets[0]?.fire("open");
    poll.mockClear();
    // A late open still refetches once, then stops polling.
    expect(poll).toHaveBeenCalledTimes(0);
    vi.advanceTimersByTime(2_000);
    expect(sockets.length).toBeGreaterThan(1);
    sockets.at(-1)?.fire("open");
    expect(poll).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(8_000);
    expect(poll).toHaveBeenCalledTimes(1);
    subscription.unsubscribe();
  });

  it("stops delivering after unsubscribe and is idempotent", () => {
    const socket = channel();
    const { events } = source(() => socket.socket);
    const client = new RecordingRpcClient({ call: vi.fn() } as unknown as ClientConnectionRpc, events);
    const seen: unknown[] = [];
    const subscription = client.subscribeEvents(event => seen.push(event), () => undefined);
    socket.fire("open");
    subscription.unsubscribe();
    subscription.unsubscribe();
    socket.fire("message", { data: 'data: {"kind":"resync"}\n\n' });
    expect(seen).toEqual([]);
    expect(socket.state.closedAs).toEqual([1000]);
  });
});
