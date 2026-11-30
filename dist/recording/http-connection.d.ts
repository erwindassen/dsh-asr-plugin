import { type ConnectionTrustRequest, type PeerAdmission } from "@deepseek-ai/dsh-client-connection";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { RecordingRpcConnection } from "./host-rpc.js";
import { PanelEventHub } from "./panel-events.js";
export interface RecordingRpcAdmission {
    admit(request: ConnectionTrustRequest): PeerAdmission;
}
type Connection = RecordingRpcAdmission;
/**
 * DSH 0.2.3 verifies credentials through a `connection.authentication` service
 * that it resolves through the fiber calling `admit`, so the call has to come
 * from a context that injected it. Older series expose no such service and
 * `admit` needs nothing, so the fallback stays the plain connection.
 */
export declare function admittingThrough(preferred: () => RecordingRpcAdmission | undefined, fallback: RecordingRpcAdmission): RecordingRpcAdmission;
/** The upgrade hand-off the DSH webserver offers when it supports streaming. */
export type RecordingWebServerUpgrade = (request: IncomingMessage, socket: object, head: Buffer) => void;
export interface RecordingWebServer {
    register(route: {
        kind: "exact";
        path: string;
        handler: (request: IncomingMessage, response: ServerResponse) => Promise<void>;
    }): () => void;
    /**
     * Present from DSH 0.1 on, but declared optional so a webserver without
     * upgrade support degrades to polling instead of failing registration.
     */
    registerUpgrade?(path: string, upgrade: RecordingWebServerUpgrade): () => void;
}
export declare function recordingHttpConnection(connection: Connection, webServer: RecordingWebServer, events?: PanelEventHub): RecordingRpcConnection;
export {};
