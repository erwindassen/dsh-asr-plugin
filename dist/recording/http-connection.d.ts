import type { IncomingMessage, ServerResponse } from "node:http";
import type { Duplex } from "node:stream";
import { PanelEventHub } from "./panel-events.js";
import { type RecordingRpcResult } from "./rpc-contract.js";
/** Route authorization policy understood by the target DSH WebServer. */
export type RecordingRouteAuth = "anonymous" | "required" | "deny";
/** One exact HTTP route on the target WebServer. The host applies `auth` before calling `handler`. */
export interface RecordingWebRoute {
    kind: "exact";
    path: string;
    auth?: RecordingRouteAuth;
    handler: (request: IncomingMessage, response: ServerResponse, peer?: unknown) => void | Promise<void>;
}
/** One upgrade route on the target WebServer. The host applies `auth` before calling `handler`. */
export interface RecordingWebUpgradeRoute {
    path: string;
    auth?: RecordingRouteAuth;
    handler: (request: IncomingMessage, socket: Duplex, head: Buffer, peer?: unknown) => void | Promise<void>;
}
/**
 * The DSH 0.3.x WebServer subset this adapter registers on. Routes are objects
 * and each registration returns its own disposer. Admission belongs to the host:
 * a `required` route only reaches its handler after DSH admits the peer.
 */
export interface RecordingWebServer {
    readonly host?: string;
    readonly protocol?: string;
    register(route: RecordingWebRoute): () => void;
    registerUpgrade(route: RecordingWebUpgradeRoute): () => void;
}
export type RecordingRpcHandler = (endpoint: string, payload: unknown, signal: AbortSignal) => Promise<RecordingRpcResult>;
/** Recording routes registered on the target WebServer; `handle` no longer takes an authority option. */
export interface RecordingWebConnection {
    readonly rpc: {
        handle(channel: string, handler: RecordingRpcHandler): () => Promise<void>;
    };
}
/**
 * Register the recording endpoints on the target WebServer. Both HTTP and
 * upgrade routes use DSH's `required` authorization: the host checks the
 * browser trust fence and the registered authentication providers before the
 * handler runs, and hands the admitted peer to the handler. This adapter keeps
 * only the RPC framing and its body/content-type/method checks.
 */
export declare function recordingHttpConnection(webServer: RecordingWebServer, events?: PanelEventHub): RecordingWebConnection;
