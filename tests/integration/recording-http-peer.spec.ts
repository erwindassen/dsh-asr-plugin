import { Context } from "@deepseek-ai/cordis";
import { request, type IncomingHttpHeaders } from "node:http";
import { expect, it, vi } from "vitest";
import { recordingHttpConnection } from "../../src/recording/http-connection.js";
import {
  installRecordingHostConnection,
  RECORDING_TEST_AUTHORIZATION,
  recordingHttpServer,
} from "../helpers/recording-http-server.js";

function send(port: string, headers: IncomingHttpHeaders): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request({
      hostname: "127.0.0.1", port, method: "POST", path: "/api/dsh-asr-recording/state",
      headers: { "content-type": "application/json", ...headers },
    }, res => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => { body += chunk; });
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on("error", reject);
    req.end(JSON.stringify({
      type: "client-request", rpcId: "peer-check", method: "dsh-asr-recording/state", payload: {},
    }));
  });
}

it("leaves host trust and credential admission to DSH before the recording handler", async () => {
  const context = new Context();
  try {
    await installRecordingHostConnection(context);
    const http = await recordingHttpServer(context);
    const handler = vi.fn(async () => ({ ok: true as const, value: null }));
    const dispose = recordingHttpConnection(http.webServer).rpc.handle("/dsh-asr-recording", handler);
    const authority = new URL(http.origin).host;
    const port = new URL(http.origin).port;
    try {
      // Loopback alone is not authentication: the target provider is still required.
      const noCredential = await send(port, { host: authority });
      expect(noCredential).toEqual({ status: 401, body: "unauthorized" });
      expect(handler).not.toHaveBeenCalled();

      // DSH rejects an untrusted Host even when the Authorization header is valid.
      const untrustedHost = await send(port, { host: "dsh.internal", authorization: RECORDING_TEST_AUTHORIZATION });
      expect(untrustedHost).toEqual({ status: 403, body: "forbidden" });
      expect(handler).not.toHaveBeenCalled();

      // DSH rejects a cross-site Origin and cross-site Fetch Metadata before authentication.
      const foreignOrigin = await send(port, {
        host: authority, authorization: RECORDING_TEST_AUTHORIZATION, origin: "https://example.com",
      });
      expect(foreignOrigin).toEqual({ status: 403, body: "forbidden" });
      const crossSite = await send(port, {
        host: authority, authorization: RECORDING_TEST_AUTHORIZATION, "sec-fetch-site": "cross-site",
      });
      expect(crossSite).toEqual({ status: 403, body: "forbidden" });
      expect(handler).not.toHaveBeenCalled();

      // A trusted same-origin request with the provider credential reaches the handler.
      const admitted = await send(port, {
        host: authority, authorization: RECORDING_TEST_AUTHORIZATION, origin: http.origin,
      });
      expect(admitted.status).toBe(200);
      expect(JSON.parse(admitted.body)).toEqual({
        type: "server-response", rpcId: "peer-check", result: { ok: true, value: null },
      });
      expect(handler).toHaveBeenCalledTimes(1);
    } finally {
      await dispose();
    }
  } finally {
    await context.fiber.dispose();
  }
});
