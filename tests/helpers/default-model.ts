import type { Context } from "@deepseek-ai/cordis";

/** Model route a host profile supplies; child agents must receive it explicitly. */
export const TEST_DEFAULT_MODEL_SELECTION = { provider: "test-provider", model: "test-model" };

export function provideTestDefaultModel(context: Context): void {
  context.provide("agentDefaultModel", {
    currentSelection: () => TEST_DEFAULT_MODEL_SELECTION,
  } as never);
}
