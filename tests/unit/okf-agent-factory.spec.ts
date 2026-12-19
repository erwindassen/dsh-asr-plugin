import { describe, expect, it } from "vitest";
import type { CreateAgentOptions, ModelSelection } from "@deepseek-ai/dsh-agent";

import { createOkfAgentFactory } from "../../src/host/okf-host.js";

const sessionId = (value: string) => value as CreateAgentOptions["sessionId"];

interface CreatedHandle {
  readonly followups: unknown[];
  readonly idleCount: number;
  readonly disposed: boolean;
}

function fakeAgentRegistry() {
  const created: CreateAgentOptions[] = [];
  const handles: CreatedHandle[] = [];
  const agents = {
    async create(options: CreateAgentOptions) {
      created.push(options);
      const handle = {
        followups: [] as unknown[],
        idleCount: 0,
        disposed: false,
      };
      handles.push(handle);
      return {
        agent: {
          followup(message: unknown) { handle.followups.push(message); },
          async whenIdle() { handle.idleCount += 1; },
          cancel() { /* interrupts are asserted through the adapter below */ },
        },
        async dispose() { handle.disposed = true; },
      };
    },
  };
  return { agents: agents as never, created, handles };
}

describe("createOkfAgentFactory", () => {
  it("passes the profile default model to a child that requests no model", async () => {
    const { agents, created } = fakeAgentRegistry();
    const selection: ModelSelection = {
      provider: "siliconflow",
      model: "deepseek-ai/DeepSeek-V4.1-Flash-1214",
      reasoningEffort: "high" as never,
    };
    const factory = createOkfAgentFactory(agents, { currentSelection: () => selection });
    const signal = new AbortController().signal;

    await factory.create({
      sessionId: sessionId("okf-ingest-1"),
      meta: { cwd: "/bundle", origin: "subagent" },
      signal,
    });

    expect(created).toEqual([{
      sessionId: sessionId("okf-ingest-1"),
      meta: { cwd: "/bundle", origin: "subagent" },
      signal,
      agentOptions: selection,
    }]);
  });

  it("reads the live selection for each child and keeps explicit child options", async () => {
    const { agents, created } = fakeAgentRegistry();
    let selection: ModelSelection = { provider: "first-provider", model: "first-model" };
    const factory = createOkfAgentFactory(agents, { currentSelection: () => selection });

    await factory.create({ sessionId: sessionId("okf-ingest-1") });
    selection = { provider: "second-provider", model: "second-model" };
    await factory.create({ sessionId: sessionId("okf-ingest-2"), agentOptions: { maxTokens: 4096 } });

    expect(created[0]?.agentOptions).toEqual({ provider: "first-provider", model: "first-model" });
    expect(created[1]?.agentOptions).toEqual({
      provider: "second-provider",
      model: "second-model",
      maxTokens: 4096,
    });
  });

  it("forwards the flattened handle contract to the created agent", async () => {
    const { agents, handles } = fakeAgentRegistry();
    const factory = createOkfAgentFactory(agents, {
      currentSelection: () => ({ provider: "provider", model: "model" }),
    });

    const handle = await factory.create({ sessionId: sessionId("okf-ingest-1") });
    handle.followup("Write the meeting page.");
    await handle.whenIdle();
    await handle.whenProgress?.();
    handle.interrupt?.();
    await handle.dispose?.();

    expect(handles[0]).toMatchObject({ idleCount: 2, disposed: true });
    expect(handles[0]?.followups).toHaveLength(1);
    expect(handles[0]?.followups[0]).toMatchObject({
      role: "user",
      content: [{ type: "text", text: "Write the meeting page." }],
      source: { kind: "user" },
    });
  });
});
