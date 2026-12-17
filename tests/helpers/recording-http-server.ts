import type { Context } from "@deepseek-ai/cordis";
import { ConnectionAuthentication, HostConnectionService } from "@deepseek-ai/dsh-client-connection";
import { createServer, type IncomingHttpHeaders, type IncomingMessage, type ServerResponse } from "node:http";
import { connect, type Socket } from "node:net";
import type { RecordingEventSource } from "../../src/client/recording-events.js";
import type { RecordingWebRoute, RecordingWebServer, RecordingWebUpgradeRoute } from "../../src/recording/http-connection.js";
import { PANEL_EVENT_CHANNEL_PATH } from "../../src/recording/panel-events.js";

type Route = RecordingWebRoute;
type UpgradeRoute = RecordingWebUpgradeRoute;

/** Credential accepted by the synthetic authentication provider installed for tests. */
export const RECORDING_TEST_AUTHORIZATION = "Bearer recording-test-owner";
export const RECORDING_TEST_AUTH_HEADERS = { authorization: RECORDING_TEST_AUTHORIZATION } as const;

/**
 * Install the target DSH connection services and a deterministic provider on
 * the given context. `HostConnectionService(ctx, trustedHosts)` takes only two
 * arguments in 0.3.x; authentication now runs through ConnectionAuthentication
 * providers registered on `connection.authentication`.
 */
export async function installRecordingHostConnection(context: Context): Promise<HostConnectionService> {
  let installed: HostConnectionService | undefined;
  await context.plugin(ctx => {
    new ConnectionAuthentication(ctx);
    ctx.inject(["connection.authentication"], connectionCtx => {
      const connection = new HostConnectionService(connectionCtx, []);
      installed = connection;
      connection.authentication.register({
        authenticate(request) {
          const authorization = request.headers instanceof Headers
            ? request.headers.get("authorization")
            : request.headers["authorization"];
          const value = Array.isArray(authorization) ? authorization[0] : authorization;
          return value === RECORDING_TEST_AUTHORIZATION ? connection.browserPeer : undefined;
        },
      });
    });
  });
  if (installed === undefined) throw new Error("HostConnectionService did not activate");
  return installed;
}

type AuthorizationDecision =
  | { kind: "allow"; peer?: { signal?: AbortSignal } }
  | { kind: "deny"; status: number };

/** Cordis event names for the target host are not in this repo's Events augmentation. */
interface HostEvents {
  bail(thisArg: unknown, event: string, ...args: unknown[]): unknown;
  waterfall(thisArg: unknown, event: string, ...args: unknown[]): unknown;
}
function hostEvents(context: Context): HostEvents {
  return context as unknown as HostEvents;
}

type TrustRequest = {
  headers: IncomingHttpHeaders;
  method: string;
  url: URL;
  transport: "http" | "upgrade";
  signal: AbortSignal;
  socket: Socket;
};

function denyBody(status: number): string {
  return status === 401 ? "unauthorized" : status === 503 ? "authentication unavailable" : "forbidden";
}

/** Mirror the target WebServer authorize pipeline: host policy, then DSH trust fence and providers. */
function authorize(
  context: Context,
  webServer: RecordingWebServer,
  trust: TrustRequest,
  policy: "anonymous" | "required" | "deny",
): AuthorizationDecision {
  if (policy === "deny") return { kind: "deny", status: 403 };
  const admission = hostEvents(context).bail(webServer, "webserver/authorize", trust, policy) as AuthorizationDecision | undefined;
  const resolved: AuthorizationDecision = admission ?? (policy === "anonymous"
    ? { kind: "allow" }
    : { kind: "deny", status: 503 });
  if (resolved.kind === "allow" && policy === "required" && resolved.peer === undefined) {
    return { kind: "deny", status: 503 };
  }
  if (resolved.kind === "allow" && resolved.peer?.signal?.aborted) {
    return { kind: "deny", status: 401 };
  }
  return resolved;
}

function upgradeDenial(status: number): string {
  const reason = status === 401 ? "Unauthorized" : status === 503 ? "Service Unavailable" : "Forbidden";
  const body = denyBody(status);
  return `HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nCache-Control: no-store\r\n`
    + `Content-Type: text/plain; charset=utf-8\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`;
}

/** One raw upgrade response, including the real socket when DSH admitted it. */
export interface RecordingUpgradeConnection {
  readonly socket: Socket;
  readonly status: number;
  readonly rawHead: string;
  readonly remainder: string;
}

/**
 * Send a real HTTP/1.1 upgrade request and wait for the response header block.
 * With no Authorization header, the target host refuses with 401; with the
 * test credential, the host admits the socket and the plugin writes its SSE
 * response head.
 */
export function openRecordingEventUpgrade(
  origin: string,
  headers: Record<string, string> = {},
  path = PANEL_EVENT_CHANNEL_PATH,
): Promise<RecordingUpgradeConnection> {
  const target = new URL(origin);
  return new Promise((resolve, reject) => {
    const socket = connect(Number(target.port), target.hostname);
    socket.on("error", reject);
    let buffer = Buffer.alloc(0);
    let settled = false;
    const finish = () => {
      if (settled) return;
      const delimiter = buffer.indexOf("\r\n\r\n");
      if (delimiter === -1) return;
      settled = true;
      socket.off("data", onData);
      socket.off("close", onClose);
      const rawHead = buffer.subarray(0, delimiter).toString("latin1");
      const remainder = buffer.subarray(delimiter + 4).toString("utf8");
      const status = Number(/^HTTP\/1\.1 (\d{3})/u.exec(rawHead)?.[1] ?? "0");
      resolve({ socket, status, rawHead, remainder });
    };
    const onData = (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      finish();
    };
    const onClose = () => {
      if (settled) return;
      settled = true;
      socket.off("data", onData);
      resolve({ socket, status: 0, rawHead: buffer.toString("latin1"), remainder: "" });
    };
    socket.on("data", onData);
    socket.on("close", onClose);
    socket.once("connect", () => {
      const lines = [
        `GET ${path} HTTP/1.1`,
        `Host: ${target.host}`,
        "Connection: Upgrade",
        "Upgrade: websocket",
        "Sec-WebSocket-Version: 13",
        "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==",
        ...Object.entries(headers).map(([name, value]) => `${name}: ${value}`),
        "",
        "",
      ];
      socket.write(lines.join("\r\n"));
    });
  });
}

/**
 * A WebSocket-like event source for tests, backed by the real raw upgrade
 * path. It emits `open` only when the host admitted the upgrade (the plugin
 * writes 200 event-stream), and emits `error`/`close` on a 401 refusal so
 * RecordingRpcClient falls back to polling. `message` carries each SSE frame.
 */
export function recordingEventSource(origin: string, headers: Record<string, string> = {}): RecordingEventSource {
  return {
    openWebSocket(path) {
      type Listener = (event: { readonly data?: unknown }) => void;
      const listeners: Record<"open" | "error" | "close" | "message", Listener[]> = {
        open: [], error: [], close: [], message: [],
      };
      let socket: Socket | undefined;
      let closed = false;
      const emit = (event: "open" | "error" | "close" | "message", data?: unknown) => {
        for (const listener of [...listeners[event]]) listener(data === undefined ? {} : { data });
      };
      const close = () => {
        if (closed) return;
        closed = true;
        socket?.destroy();
        emit("close");
      };
      void openRecordingEventUpgrade(origin, headers, path).then(upgrade => {
        socket = upgrade.socket;
        if (closed) { socket.destroy(); return; }
        if (upgrade.status !== 200) {
          emit("error");
          close();
          return;
        }
        socket.setEncoding("utf8");
        let pending = upgrade.remainder;
        const consume = (chunk: string) => {
          pending += chunk;
          let cut = pending.indexOf("\n\n");
          while (cut !== -1) {
            const frame = pending.slice(0, cut);
            pending = pending.slice(cut + 2);
            if (frame !== "") emit("message", frame);
            cut = pending.indexOf("\n\n");
          }
        };
        socket.on("data", consume);
        socket.on("error", () => { emit("error"); close(); });
        socket.on("close", () => { emit("close"); });
        emit("open");
        if (pending !== "") consume("");
      }).catch(() => { emit("error"); close(); });
      return {
        send() { /* the recording event channel is receive-only */ },
        close() { close(); },
        addEventListener(event, listener) { listeners[event].push(listener); },
      };
    },
  };
}

/**
 * In-process WebServer stand-in for the target 0.3.x contract. It registers
 * WebRoute/WebUpgradeRoute objects, runs the same host-side authorization
 * pipeline before handlers (including DSH `webserver/authorize` listeners and
 * the required-peer checks), and serves exact HTTP routes and upgrades on a
 * loopback port. It never trusts loopback by itself: admission is exactly the
 * installed HostConnectionService/ConnectionAuthentication result.
 */
export async function recordingHttpServer(context: Context, missingStatus = 404) {
  const routes = new Map<string, Route>();
  const upgrades = new Map<string, UpgradeRoute>();
  const active = new Set<Promise<void>>();
  const sockets = new Set<Socket>();
  const webServer: RecordingWebServer = {
    host: "127.0.0.1",
    protocol: "http:",
    register(route) {
      if (routes.has(route.path)) throw new Error(`webserver: duplicate exact route "${route.path}"`);
      routes.set(route.path, route);
      return () => { if (routes.get(route.path) === route) routes.delete(route.path); };
    },
    registerUpgrade(route) {
      if (upgrades.has(route.path)) throw new Error(`webserver: duplicate upgrade route "${route.path}"`);
      upgrades.set(route.path, route);
      return () => { if (upgrades.get(route.path) === route) upgrades.delete(route.path); };
    },
  };
  const track = (pending: Promise<void>) => {
    active.add(pending);
    void pending.catch(() => {}).finally(() => active.delete(pending));
    return pending;
  };
  const server = createServer(async (request: IncomingMessage, response: ServerResponse) => {
    const target = new URL(request.url ?? "/", "http://x");
    const route = routes.get(target.pathname);
    if (route === undefined) {
      response.writeHead(missingStatus);
      response.end();
      return;
    }
    const controller = new AbortController();
    const abort = () => { if (!response.writableEnded) controller.abort(); };
    request.once("aborted", abort);
    response.once("close", abort);
    const trust: TrustRequest = {
      headers: request.headers,
      method: request.method ?? "GET",
      url: target,
      transport: "http",
      signal: controller.signal,
      socket: request.socket,
    };
    const admission = authorize(context, webServer, trust, route.auth ?? "required");
    if (admission.kind === "deny") {
      response.writeHead(admission.status, { "Cache-Control": "no-store" });
      response.end(denyBody(admission.status));
      return;
    }
    const pending = Promise.resolve().then(() => route.handler(request, response, admission.peer)).then(() => undefined);
    track(pending).catch(() => {
      if (!response.headersSent) response.writeHead(500);
      if (!response.writableEnded) response.end();
    });
    await pending.catch(() => {});
  });
  server.on("connection", socket => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });
  server.on("upgrade", (request: IncomingMessage, socket: Socket, head: Buffer) => {
    const target = new URL(request.url ?? "/", "http://x");
    const route = upgrades.get(target.pathname);
    if (route === undefined) { socket.destroy(); return; }
    const controller = new AbortController();
    socket.once("close", () => controller.abort());
    const trust: TrustRequest = {
      headers: request.headers,
      method: request.method ?? "GET",
      url: target,
      transport: "upgrade",
      signal: controller.signal,
      socket,
    };
    const admission = authorize(context, webServer, trust, route.auth ?? "required");
    if (admission.kind === "deny") {
      socket.end(upgradeDenial(admission.status));
      return;
    }
    const next = async () => { if (!socket.destroyed) await route.handler(request, socket, head, admission.peer); };
    const pending = Promise.resolve(hostEvents(context).waterfall(webServer, "webserver/upgrade", request, socket, head, admission.peer, next))
      .then(() => undefined)
      .catch(() => { socket.destroy(); });
    track(pending);
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("HTTP address missing");
  await context.plugin(ctx => {
    ctx.provide("webServer", webServer as never);
    ctx.effect(() => async () => {
      routes.clear();
      upgrades.clear();
      for (const socket of sockets) socket.destroy();
      server.closeAllConnections();
      await new Promise<void>(resolve => server.close(() => resolve()));
    });
  });
  const origin = `http://127.0.0.1:${address.port}`;
  const url = (endpoint: string) => `${origin}/api/dsh-asr-recording/${endpoint}`;
  const call = (endpoint: string, payload: unknown = {}, signal?: AbortSignal, options: RequestInit = {}) => {
    const { headers, ...rest } = options;
    return fetch(url(endpoint), {
      method: "POST",
      body: JSON.stringify({ type: "client-request", rpcId: "http-test", method: `dsh-asr-recording/${endpoint}`, payload }),
      ...rest,
      headers: {
        ...RECORDING_TEST_AUTH_HEADERS,
        "content-type": "application/json",
        ...(headers as Record<string, string> | undefined),
      },
      ...(signal === undefined ? {} : { signal }),
    });
  };
  return Object.assign(call, {
    webServer,
    origin,
    url,
    openUpgrade: (headers: Record<string, string> = {}) => openRecordingEventUpgrade(origin, headers),
    whenIdle: () => Promise.all([...active]).then(() => undefined),
  });
}
