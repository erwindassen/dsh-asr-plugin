import type { RecordingEventRpc } from "../recording/rpc-contract.js";
export declare function parseRecordingEvent(value: unknown): RecordingEventRpc;
/** One decoded server-sent frame: its ordering id and its event. */
export interface RecordingEventFrame {
    readonly id: number | null;
    readonly event: RecordingEventRpc;
}
/**
 * Parses an `id:` / `data:` frame. Field names and comment lines are ignored,
 * and only the last `data:` line of a frame is read, as SSE specifies.
 */
export declare function parseEventFrame(frame: string): RecordingEventFrame | null;
/** A subscription to the panel event channel. */
export interface RecordingEventSubscription {
    /** Stop receiving events and release the channel. */
    readonly unsubscribe: () => void;
}
/** How long the client waits for the channel before deciding it is unavailable. */
export declare const EVENT_CHANNEL_OPEN_MS = 5000;
/** Polling cadence while the channel is unavailable or reconnecting. */
export declare const EVENT_CHANNEL_POLL_MS = 4000;
/** Reconnect delay after the channel closes; the client polls meanwhile. */
export declare const EVENT_CHANNEL_RETRY_MS = 2000;
/**
 * The slice of `ConnectionHandle` the event channel needs. Declared
 * structurally so a client built from a bare `ClientConnectionRpc` still
 * compiles and falls back to polling.
 */
export interface RecordingEventSource {
    openWebSocket(path: string): {
        send(data: string): void;
        close(code?: number, reason?: string): void;
        addEventListener(event: "open" | "error" | "close" | "message", listener: (event: {
            readonly data?: unknown;
        }) => void): void;
    };
}
