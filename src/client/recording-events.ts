import type { RecordingEventRpc } from "../recording/rpc-contract.js";

/**
 * Invalidation events, validated the same way every other host value is: a
 * malformed event throws instead of reaching the UI as a half-truth.
 */
const CHANGE_REASONS = ["created", "transcribed", "deleted", "audio-deleted", "ingested"] as const;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("INVALID_RESPONSE");
  return value as Record<string, unknown>;
}

function exact(value: Record<string, unknown>, keys: readonly string[]): void {
  if (Object.keys(value).length !== keys.length || keys.some((key) => !Object.hasOwn(value, key))) {
    throw new Error("INVALID_RESPONSE");
  }
}

function meetingId(value: unknown): string {
  if (typeof value !== "string" || !UUID_PATTERN.test(value)) throw new Error("INVALID_RESPONSE");
  return value;
}

export function parseRecordingEvent(value: unknown): RecordingEventRpc {
  const item = record(value);
  if (item.kind === "resync") {
    exact(item, ["kind"]);
    return { kind: "resync" };
  }
  if (item.kind === "meetings/changed") {
    exact(item, ["kind", "reason", "meeting_id"]);
    const reason = item.reason;
    if (typeof reason !== "string" || !(CHANGE_REASONS as readonly string[]).includes(reason)) {
      throw new Error("INVALID_RESPONSE");
    }
    return { kind: "meetings/changed", reason: reason as typeof CHANGE_REASONS[number], meeting_id: meetingId(item.meeting_id) };
  }
  if (item.kind === "recording/changed") {
    exact(item, ["kind", "meeting_id"]);
    return { kind: "recording/changed", meeting_id: item.meeting_id === null ? null : meetingId(item.meeting_id) };
  }
  throw new Error("INVALID_RESPONSE");
}

/** One decoded server-sent frame: its ordering id and its event. */
export interface RecordingEventFrame {
  readonly id: number | null;
  readonly event: RecordingEventRpc;
}

/**
 * Parses an `id:` / `data:` frame. Field names and comment lines are ignored,
 * and only the last `data:` line of a frame is read, as SSE specifies.
 */
export function parseEventFrame(frame: string): RecordingEventFrame | null {
  let id: number | null = null;
  const data: string[] = [];
  for (const line of frame.split("\n")) {
    if (line === "" || line.startsWith(":")) continue;
    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    const raw = colon === -1 ? "" : line.slice(colon + 1);
    const text = raw.startsWith(" ") ? raw.slice(1) : raw;
    if (field === "id" && /^\d{1,15}$/u.test(text)) id = Number(text);
    if (field === "data") data.push(text);
  }
  if (data.length === 0) return null;
  return { id, event: parseRecordingEvent(JSON.parse(data.join("\n")) as unknown) };
}

/** A subscription to the panel event channel. */
export interface RecordingEventSubscription {
  /** Stop receiving events and release the channel. */
  readonly unsubscribe: () => void;
}

/** How long the client waits for the channel before deciding it is unavailable. */
export const EVENT_CHANNEL_OPEN_MS = 5_000;
/** Polling cadence while the channel is unavailable or reconnecting. */
export const EVENT_CHANNEL_POLL_MS = 4_000;
/** Reconnect delay after the channel closes; the client polls meanwhile. */
export const EVENT_CHANNEL_RETRY_MS = 2_000;

/**
 * The slice of `ConnectionHandle` the event channel needs. Declared
 * structurally so a client built from a bare `ClientConnectionRpc` still
 * compiles and falls back to polling.
 */
export interface RecordingEventSource {
  openWebSocket(path: string): {
    send(data: string): void;
    close(code?: number, reason?: string): void;
    addEventListener(
      event: "open" | "error" | "close" | "message",
      listener: (event: { readonly data?: unknown }) => void,
    ): void;
  };
}
