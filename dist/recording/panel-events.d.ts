import type { IncomingMessage } from "node:http";
import type { RecordingEventRpc } from "./rpc-contract.js";
/**
 * Invalidation events the host publishes for the panel. They travel both over
 * the event channel and through a Cordis context, so the recorder stays a
 * plain synchronous callback.
 */
export declare const PANEL_EVENT_MEETINGS_CHANGED = "dsh-asr/panel:meetings-changed";
export declare const PANEL_EVENT_RECORDING_CHANGED = "dsh-asr/panel:recording-changed";
/** Why the stored meeting list is stale; mirrors the frozen event reasons. */
export type MeetingChangeReason = Extract<RecordingEventRpc, {
    kind: "meetings/changed";
}>["reason"];
/** Narrow emitter shape, structurally satisfied by a Cordis `Context`. */
export interface PanelEventEmitter {
    emit(event: string, ...args: readonly unknown[]): unknown;
}
/** The subset of one upgraded client socket this hub uses. */
export interface PanelEventSocket {
    write(chunk: string): boolean;
    destroy(): unknown;
    on(event: string, listener: () => void): unknown;
    off?(event: string, listener: () => void): unknown;
    readonly writableEnded: boolean;
}
/** One upgraded socket, as the webserver upgrade route hands it over. */
export interface PanelEventUpgrade {
    readonly request: IncomingMessage;
    readonly socket: object;
    readonly head: Buffer;
}
/** Route path the browser opens for the event channel. */
export declare const PANEL_EVENT_CHANNEL_PATH = "/dsh-asr-recording/events";
/**
 * Fan-out for the panel's invalidation envelope.
 *
 * An event names what changed and never carries the changed row, so a
 * subscriber refetches only what it shows. Frames are numbered so a short
 * disconnect is repaired by replay rather than a blind refetch. No write is
 * ever awaited and no subscriber can stall another: a socket that refuses
 * bytes gets them buffered, and losing the buffer costs one `resync`.
 */
export declare class PanelEventHub {
    private readonly subscribers;
    private nextId;
    private sequence;
    private readonly history;
    private historyBytes;
    private heartbeat;
    /** Number of attached subscribers. */
    get subscriberCount(): number;
    /** Sequence number of the newest published frame. */
    get lastSequence(): number;
    /**
     * Accept one upgraded socket for `channel` and return its detach function, or
     * null when the upgrade is not a subscription for that channel.
     */
    accept(upgrade: PanelEventUpgrade, channel?: string): (() => void) | null;
    /** Publish one invalidation envelope to every subscriber. */
    publish(event: RecordingEventRpc): void;
    /** Detach every subscriber and stop the heartbeat. Sockets stay with their owner. */
    close(): void;
    private attach;
    private detach;
    private write;
    private flush;
    /**
     * Run one heartbeat only while a socket refuses bytes, and only then: an idle
     * channel costs no timer, and a stuck subscriber is eventually collected.
     */
    private settle;
    private idOf;
}
