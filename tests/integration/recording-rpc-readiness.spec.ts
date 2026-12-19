import { Context } from "@deepseek-ai/cordis";
import AgentRegistry from "@deepseek-ai/dsh-agent";
import SystemPrompt from "@deepseek-ai/dsh-system-prompt";
import ToolRuntime from "@deepseek-ai/dsh-tools";
import LocalJobRegistry from "@deepseek-ai/dsh-jobs-local";
import LocalSubprocessRuntime from "@deepseek-ai/dsh-subprocess-local";
import SessionProjectionRegistry from "@deepseek-ai/dsh-session-projection";
import * as NativeToolRegistry from "@deepseek-ai/dsh-tool-registry-native";
import type { ClientConnectionRpc } from "@deepseek-ai/dsh-client-connection/client";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import * as plugin from "../../src/index.js";
import { readModelStatus } from "../../src/client/model-settings-client.js";
import { installRecordingHostConnection, recordingHttpServer } from "../helpers/recording-http-server.js";
import { DetachedSessionDataService } from "../helpers/detached-session.js";
import { provideTestDefaultModel } from "../helpers/default-model.js";

it.each([404, 405])("recovers model reads when hot activation registers routes after HTTP %s", async missing => {
  const context = new Context();
  const root = await mkdtemp(join(tmpdir(), "dsh-asr-rpc-ready-"));
  const observed: number[] = [];
  let activation: PromiseLike<unknown> | undefined;
  try {
    provideTestDefaultModel(context);
    for (const provider of [DetachedSessionDataService, SessionProjectionRegistry, AgentRegistry, SystemPrompt, ToolRuntime, NativeToolRegistry, LocalJobRegistry, LocalSubprocessRuntime]) {
      await context.plugin(provider);
    }
    await installRecordingHostConnection(context);
    const http = await recordingHttpServer(context, missing);
    const rpc = { async call(_channel: string, method: string, payload: unknown, signal?: AbortSignal) {
      const response = await http(method.slice("dsh-asr-recording/".length), payload, signal);
      observed.push(response.status);
      if (!response.ok) {
        activation ??= context.plugin(plugin, { data_dir: root });
        throw new Error(`transport failure for /api/${method}: HTTP ${response.status}`);
      }
      return (await response.json() as { result: unknown }).result;
    } } as ClientConnectionRpc;
    const status = await readModelStatus(rpc, new AbortController().signal);
    expect(status.mode).toBe("base");
    expect(observed[0]).toBe(missing);
    expect(observed.at(-1)).toBe(200);
  } finally {
    await activation;
    await context.fiber.dispose();
    await rm(root, { recursive: true, force: true });
  }
});
