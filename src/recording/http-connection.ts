import { clientRequestSchema } from "@deepseek-ai/dsh-client-connection";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Duplex } from "node:stream";
import { PANEL_EVENT_CHANNEL_PATH, PanelEventHub } from "./panel-events.js";
import { RECORDING_RPC_ENDPOINTS, type RecordingRpcResult } from "./rpc-contract.js";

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

export type RecordingRpcHandler = (
  endpoint: string,
  payload: unknown,
  signal: AbortSignal,
) => Promise<RecordingRpcResult>;

/** Recording routes registered on the target WebServer; `handle` no longer takes an authority option. */
export interface RecordingWebConnection {
  readonly rpc: { handle(channel: string, handler: RecordingRpcHandler): () => Promise<void> };
}

const MAX_BODY_BYTES = 64 * 1024;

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

async function dispatch(request: IncomingMessage, endpoint: string, handler: RecordingRpcHandler, signal: AbortSignal): Promise<Response> {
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

async function serve(request: IncomingMessage, response: ServerResponse, endpoint: string, handler: RecordingRpcHandler): Promise<void> {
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
 * Register the recording endpoints on the target WebServer. Both HTTP and
 * upgrade routes use DSH's `required` authorization: the host checks the
 * browser trust fence and the registered authentication providers before the
 * handler runs, and hands the admitted peer to the handler. This adapter keeps
 * only the RPC framing and its body/content-type/method checks.
 */
export function recordingHttpConnection(
  webServer: RecordingWebServer,
  events: PanelEventHub = new PanelEventHub(),
): RecordingWebConnection {
  return { rpc: { handle: (_channel, handler) => {
    const removers = RECORDING_RPC_ENDPOINTS.map(endpoint => webServer.register({
      kind: "exact", path: `/api/dsh-asr-recording/${endpoint}`,
      handler: (request, response) => serve(request, response, endpoint, handler),
      auth: "required",
    }));
    // An exact route cannot stream, so the event channel is an upgrade route.
    // The host admits the upgrade before the hub accepts the raw socket.
    const removeUpgrade = webServer.registerUpgrade({
      path: PANEL_EVENT_CHANNEL_PATH,
      handler: (request, socket, head) => { events.accept({ request, socket, head }); },
      auth: "required",
    });
    return async () => { removeUpgrade(); for (const remove of removers) remove(); };
  } } };
}
