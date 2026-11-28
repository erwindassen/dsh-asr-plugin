import { clientRequestSchema, type ConnectionTrustRequest, type PeerAdmission } from "@deepseek-ai/dsh-client-connection";
import type { IncomingMessage, ServerResponse } from "node:http";
import { isIP } from "node:net";
import type { RecordingRpcConnection } from "./host-rpc.js";
import { PANEL_EVENT_CHANNEL_PATH, PanelEventHub, type PanelEventUpgrade } from "./panel-events.js";
import { RECORDING_RPC_ENDPOINTS } from "./rpc-contract.js";

// `admit` is the one trust gate present in every admitted DSH series; DSH 0.2.3
// dropped the `requestRejection` convenience alias that wrapped it.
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
export function admittingThrough(
  preferred: () => RecordingRpcAdmission | undefined,
  fallback: RecordingRpcAdmission,
): RecordingRpcAdmission {
  return { admit: request => (preferred() ?? fallback).admit(request) };
}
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
type Handler = Parameters<RecordingRpcConnection["rpc"]["handle"]>[1];
const MAX_BODY_BYTES = 64 * 1024;

function isLoopbackPeer(address: string | undefined): boolean {
  if (address === undefined) return false;
  const normalized = address.startsWith("::ffff:") ? address.slice(7) : address;
  return normalized === "::1" || (isIP(normalized) === 4 && normalized.startsWith("127."));
}

async function requestBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > MAX_BODY_BYTES) throw Object.assign(new Error("Request too large"), { status: 413 });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function dispatch(request: IncomingMessage, endpoint: string, handler: Handler, signal: AbortSignal): Promise<Response> {
  if (request.method !== "POST") return new Response("not found", { status: 404 });
  if (request.headers["content-type"]?.split(";", 1)[0]?.trim().toLowerCase() !== "application/json") {
    return new Response("invalid content type", { status: 415 });
  }
  const declaredBytes = Number(request.headers["content-length"]);
  if (declaredBytes > MAX_BODY_BYTES) return new Response("request too large", { status: 413 });
  let body: unknown;
  try { body = JSON.parse(await requestBody(request)); }
  catch (error) {
    const status = error instanceof Error && "status" in error && error.status === 413 ? 413 : 400;
    return new Response("invalid request", { status });
  }
  const parsed = clientRequestSchema.safeParse(body);
  if (!parsed.success || parsed.data.method !== `dsh-asr-recording/${endpoint}`) {
    return new Response("invalid request", { status: 400 });
  }
  const result = await handler(endpoint, parsed.data.payload, signal);
  return Response.json({ type: "server-response", rpcId: parsed.data.rpcId, result });
}

function admissionRejection(admission: PeerAdmission): number | undefined {
  return "rejection" in admission ? admission.rejection : undefined;
}

async function serve(request: IncomingMessage, response: ServerResponse, connection: Connection, endpoint: string, handler: Handler): Promise<void> {
  let rejection: number | undefined;
  try {
    rejection = isLoopbackPeer(request.socket.remoteAddress) ? admissionRejection(connection.admit(request)) : 403;
  } catch {
    // `admit` resolves the credential verifier through the calling fiber; if it
    // throws the gate is unavailable, which is not the caller's fault.
    if (!response.destroyed) { response.writeHead(503, { connection: "close" }); response.end("authentication unavailable"); }
    return;
  }
  if (rejection !== undefined) {
    response.writeHead(rejection, { connection: "close" }); response.end("request rejected"); return;
  }
  const controller = new AbortController();
  const disconnect = () => { if (!response.writableEnded) controller.abort(); };
  response.on("close", disconnect);
  try {
    const result = await dispatch(request, endpoint, handler, controller.signal);
    if (response.destroyed) return;
    response.writeHead(result.status, { ...Object.fromEntries(result.headers), connection: "close" });
    response.end(await result.text());
  } catch {
    if (!response.destroyed) { response.writeHead(500); response.end("request failed"); }
  } finally { response.off("close", disconnect); }
}

/**
 * Admission for an upgrade hand-off. The request never reaches a response, so a
 * peer that is not admitted is answered here and its socket dropped.
 */
function admitUpgrade(request: IncomingMessage, connection: Connection, socket: object): boolean {
  let rejection: number | undefined;
  try {
    rejection = isLoopbackPeer(request.socket.remoteAddress) ? admissionRejection(connection.admit(request)) : 403;
  } catch {
    rejection = 503;
  }
  if (rejection === undefined) return true;
  const sink = socket as { write?: (chunk: string) => boolean; destroy?: () => void };
  try {
    if (typeof sink.write === "function") {
      sink.write(`HTTP/1.1 ${rejection} ${rejection === 503 ? "Service Unavailable" : "Forbidden"}\r\n`
        + "connection: close\r\ncontent-length: 0\r\n\r\n");
    }
  } catch {
    // The peer is already gone.
  }
  try { sink.destroy?.(); } catch { /* already gone */ }
  return false;
}

export function recordingHttpConnection(
  connection: Connection,
  webServer: RecordingWebServer,
  events: PanelEventHub = new PanelEventHub(),
): RecordingRpcConnection {
  return { rpc: { handle: (_channel, handler) => {
    const removers = RECORDING_RPC_ENDPOINTS.map(endpoint => webServer.register({
      kind: "exact", path: `/api/dsh-asr-recording/${endpoint}`,
      handler: (request, response) => serve(request, response, connection, endpoint, handler),
    }));
    // An exact route cannot stream, so the event channel is an upgrade route.
    // Without upgrade support the client finds no channel and polls.
    const registerUpgrade = webServer.registerUpgrade;
    if (typeof registerUpgrade === "function") {
      removers.push(registerUpgrade.call(webServer, PANEL_EVENT_CHANNEL_PATH,
        (request, socket, head) => {
          if (!admitUpgrade(request, connection, socket)) return;
          const upgrade: PanelEventUpgrade = { request, socket, head };
          events.accept(upgrade);
        }));
    }
    return async () => { for (const remove of removers) remove(); };
  } } };
}
