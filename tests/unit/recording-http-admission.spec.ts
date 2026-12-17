import { Context } from "@deepseek-ai/cordis";
import type { ClientConnectionRpc } from "@deepseek-ai/dsh-client-connection/client";
import { describe, expect, it, vi } from "vitest";
import { parseEventFrame } from "../../src/client/recording-events.js";
import { RecordingRpcClient } from "../../src/client/recording-rpc-client.js";
import {
  recordingHttpConnection,
  type RecordingWebRoute,
  type RecordingWebServer,
  type RecordingWebUpgradeRoute,
} from "../../src/recording/http-connection.js";
import { PANEL_EVENT_CHANNEL_PATH, PanelEventHub } from "../../src/recording/panel-events.js";
import { RECORDING_RPC_ENDPOINTS, type RecordingRpcResult } from "../../src/recording/rpc-contract.js";
import {
  installRecordingHostConnection,
  RECORDING_TEST_AUTH_HEADERS,
  recordingEventSource,
  recordingHttpServer,
} from "../helpers/recording-http-server.js";

function requestBody(endpoint = "state", payload: unknown = {}): string {
  return JSON.stringify({
    type: "client-request", rpcId: "http-test", method: `dsh-asr-recording/${endpoint}`, payload,
  });
}

function recordingHandler() {
  return vi.fn(async (
    _endpoint: string,
    _payload: unknown,
    _signal: AbortSignal,
  ): Promise<RecordingRpcResult> => ({ ok: true, value: null }));
}

describe("recording route admission", () => {
  it("registers one exact required HTTP route per endpoint and one required upgrade route", async () => {
    const routes: RecordingWebRoute[] = [];
    const upgrades: RecordingWebUpgradeRoute[] = [];
    const removeHttp = Array.from({ length: RECORDING_RPC_ENDPOINTS.length }, () => vi.fn());
    const removeUpgrade = vi.fn();
    let next = 0;
    const webServer: RecordingWebServer = {
      register(route) { routes.push(route); return removeHttp[next++]!; },
      registerUpgrade(route) { upgrades.push(route); return removeUpgrade; },
    };

    const dispose = recordingHttpConnection(webServer).rpc.handle("/dsh-asr-recording", recordingHandler());

    expect(routes.map(route => route.path)).toEqual(
      RECORDING_RPC_ENDPOINTS.map(endpoint => `/api/dsh-asr-recording/${endpoint}`),
    );
    expect(routes.every(route => route.kind === "exact" && route.auth === "required")).toBe(true);
    expect(upgrades).toHaveLength(1);
    expect(upgrades[0]?.path).toBe(PANEL_EVENT_CHANNEL_PATH);
    expect(upgrades[0]?.auth).toBe("required");
    expect(typeof upgrades[0]?.handler).toBe("function");

    await dispose();
    expect(removeUpgrade).toHaveBeenCalledTimes(1);
    for (const remove of removeHttp) expect(remove).toHaveBeenCalledTimes(1);
  });

  it("refuses unauthenticated HTTP and upgrade requests before the plugin handlers, then admits a credential", async () => {
    const context = new Context();
    const hub = new PanelEventHub();
    try {
      await installRecordingHostConnection(context);
      const http = await recordingHttpServer(context);
      const handler = recordingHandler();
      const dispose = recordingHttpConnection(http.webServer, hub).rpc.handle("/dsh-asr-recording", handler);
      try {
        // No Authorization header: DSH authentication returns 401 before the RPC handler runs.
        const refusedHttp = await fetch(http.url("state"), {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: requestBody(),
        });
        expect(refusedHttp.status).toBe(401);
        expect(await refusedHttp.text()).toBe("unauthorized");
        expect(handler).not.toHaveBeenCalled();

        // No Authorization header: DSH refuses the raw upgrade before PanelEventHub.accept runs.
        const refusedUpgrade = await http.openUpgrade();
        expect(refusedUpgrade.status).toBe(401);
        expect(refusedUpgrade.rawHead).toContain("HTTP/1.1 401 Unauthorized");
        refusedUpgrade.socket.destroy();
        expect(hub.subscriberCount).toBe(0);

        // The same request with the provider credential reaches the handler with its normal framing.
        const admitted = await http("state");
        expect(admitted.status).toBe(200);
        expect(await admitted.json()).toEqual({
          type: "server-response", rpcId: "http-test", result: { ok: true, value: null },
        });
        expect(handler).toHaveBeenCalledTimes(1);
        expect(handler.mock.calls[0]?.[0]).toBe("state");
        expect(handler.mock.calls[0]?.[1]).toEqual({});
        expect(handler.mock.calls[0]?.[2]).toBeInstanceOf(AbortSignal);

        // A real HTTP/1.1 upgrade with the credential reaches the hub: 200 event-stream and live frames.
        const admittedUpgrade = await http.openUpgrade({ ...RECORDING_TEST_AUTH_HEADERS });
        expect(admittedUpgrade.status).toBe(200);
        expect(admittedUpgrade.rawHead).toContain("HTTP/1.1 200 OK");
        expect(admittedUpgrade.rawHead.toLowerCase()).toContain("content-type: text/event-stream");
        expect(hub.subscriberCount).toBe(1);
        let received = admittedUpgrade.remainder;
        admittedUpgrade.socket.setEncoding("utf8");
        admittedUpgrade.socket.on("data", (chunk: string) => { received += chunk; });
        hub.publish({ kind: "recording/changed", meeting_id: null });
        await expect.poll(() => received).toContain("recording/changed");
        expect(received.split("\n\n").filter(Boolean).map(parseEventFrame)).toContainEqual({
          id: 1, event: { kind: "recording/changed", meeting_id: null },
        });
        admittedUpgrade.socket.destroy();
        await expect.poll(() => hub.subscriberCount).toBe(0);
      } finally {
        await dispose();
        hub.close();
      }
    } finally {
      await context.fiber.dispose();
    }
  });

  it("falls back to polling when the host refuses the RecordingRpcClient event upgrade", async () => {
    const context = new Context();
    const hub = new PanelEventHub();
    try {
      await installRecordingHostConnection(context);
      const http = await recordingHttpServer(context);
      const dispose = recordingHttpConnection(http.webServer, hub).rpc.handle("/dsh-asr-recording", recordingHandler());
      try {
        // No credentials: the real raw upgrade is refused with 401 and the client polls.
        const client = new RecordingRpcClient({} as ClientConnectionRpc, recordingEventSource(http.origin));
        const events: unknown[] = [];
        let polls = 0;
        const subscription = client.subscribeEvents(event => events.push(event), () => { polls += 1; });
        await expect.poll(() => polls).toBe(1);
        expect(events).toEqual([]);
        expect(hub.subscriberCount).toBe(0);
        subscription.unsubscribe();

        // With the credential the host admits the upgrade: the client opens without a polling interval and receives frames.
        const admitted = new RecordingRpcClient(
          {} as ClientConnectionRpc,
          recordingEventSource(http.origin, { ...RECORDING_TEST_AUTH_HEADERS }),
        );
        const pushed: unknown[] = [];
        let admittedPolls = 0;
        const subscribed = admitted.subscribeEvents(event => pushed.push(event), () => { admittedPolls += 1; });
        await expect.poll(() => hub.subscriberCount).toBe(1);
        expect(admittedPolls).toBe(1);
        hub.publish({ kind: "recording/changed", meeting_id: null });
        await expect.poll(() => pushed).toContainEqual({ kind: "recording/changed", meeting_id: null });
        subscribed.unsubscribe();
        await expect.poll(() => hub.subscriberCount).toBe(0);
      } finally {
        await dispose();
        hub.close();
      }
    } finally {
      await context.fiber.dispose();
    }
  });
});
