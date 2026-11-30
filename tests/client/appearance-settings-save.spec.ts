import { createElement, Fragment, isValidElement, type ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import type { ConfigPageForm } from "@deepseek-ai/dsh-client-ui-plugin-manager/client";
import type { ClientConnectionRpc } from "@deepseek-ai/dsh-client-connection/client";

const hooks = vi.hoisted(() => ({
  cells: [] as unknown[], cursor: 0, refs: [] as unknown[], refCursor: 0,
}));
vi.mock("react", async original => ({
  ...await original<typeof import("react")>(),
  useId: () => "id",
  useRef: (initial: unknown) => {
    const index = hooks.refCursor++;
    if (!(index in hooks.refs)) hooks.refs[index] = { current: initial };
    return hooks.refs[index];
  },
  useState: (initial: unknown) => {
    const index = hooks.cursor++;
    if (!(index in hooks.cells)) hooks.cells[index] = initial;
    return [hooks.cells[index], (value: unknown) => {
      hooks.cells[index] = typeof value === "function" ? value(hooks.cells[index]) : value;
    }];
  },
}));
vi.mock("@deepseek-ai/dsh-client-ui-primitives", () => ({
  Button: (props: object) => createElement("button", props),
  Input: (props: object) => createElement("input", props),
  Switch: () => null,
}));
import { TranscriptSettings } from "../../src/client/TranscriptSettings.js";

interface NodeProps {
  children?: ReactNode; onClick?: () => void; style?: Record<string, string>; "data-appearance-refusal"?: string;
  onChange?: (event: { target: { value: string } }) => void;
}
function flatten(node: ReactNode): Array<{ type: unknown; props: NodeProps }> {
  if (Array.isArray(node)) return node.flatMap(flatten);
  if (!isValidElement<NodeProps>(node)) return [];
  if (node.type === Fragment) return flatten(node.props.children);
  if (typeof node.type === "function") return flatten((node.type as (props: NodeProps) => ReactNode)(node.props));
  return [{ type: node.type, props: node.props }, ...flatten(node.props.children)];
}

function fixture(options: { readonly accepted: boolean; readonly reason?: string }) {
  const formMutate = vi.fn(async () => options.accepted);
  const form = {
    state: { writable: true, status: "ready", revision: 7, value: {} },
    mutate: formMutate,
  } as unknown as ConfigPageForm;
  const remoteMutate = vi.fn(async () => options.reason === undefined
    ? { ok: true as const }
    : { ok: false as const, error: { message: options.reason } });
  const render = () => {
    hooks.cursor = 0;
    hooks.refCursor = 0;
    return flatten(createElement(TranscriptSettings, { form, rpc: {} as ClientConnectionRpc, t: (key: string) => key,
      remote: { mutate: remoteMutate } }));
  };
  const section = () => render().find(node => node.props.style !== undefined
    && "--dsh-asr-font-family" in node.props.style);
  // The family field is a plain input; the size slider is `type="range"`.
  const typeFamily = (value: string) => {
    const tree = render();
    const field = tree.filter(node => node.type === "input")
      .findLast(node => (node.props as { type?: string }).type !== "range");
    field!.props.onChange!({ target: { value } });
    render();
  };
  const save = async () => {
    const buttons = render().filter(node => node.type === "button");
    // The OKF section owns the first two; Save and Reset close the page.
    const button = buttons.at(-2);
    button!.props.onClick!();
    for (let i = 0; i < 8; i++) await Promise.resolve();
  };
  const visibleText = (): string => render().map(node => String(node.props.children ?? "")).join(" ");
  return { render, typeFamily, save, formMutate, remoteMutate, visibleText, section };
}

beforeEach(() => { hooks.cells = []; hooks.cursor = 0; hooks.refs = []; hooks.refCursor = 0; });

it("sends both appearance fields with the revision the form last published", async () => {
  const page = fixture({ accepted: true });
  page.typeFamily("Hack Nerd Font");
  await page.save();
  expect(page.formMutate).toHaveBeenCalledWith([
    { op: "set", path: ["ui_font_family"], value: "Hack Nerd Font" },
    { op: "set", path: ["ui_font_scale"], value: 1 },
  ], 7);
  expect(page.remoteMutate).not.toHaveBeenCalled();
});

it("prints the Host's own reason when it refuses the write", async () => {
  // The shared form returns `false` and drops the response; without the replay
  // the user sees a generic failure and nothing to act on.
  const page = fixture({ accepted: false, reason: "value violates the schema for ui_font_scale" });
  page.typeFamily("Hack Nerd Font");
  await page.save();
  expect(page.remoteMutate).toHaveBeenCalledWith("dsh-asr", [
    { op: "set", path: ["ui_font_family"], value: "Hack Nerd Font" },
    { op: "set", path: ["ui_font_scale"], value: 1 },
  ], 7);
  const refusal = page.render().find(node => "data-appearance-refusal" in node.props);
  expect(refusal).toBeDefined();
  expect(refusal?.props["data-appearance-refusal"]).toBe("value violates the schema for ui_font_scale");
});

it("accepts the replay when the Host takes it, so a form refusal is not final", async () => {
  const page = fixture({ accepted: false });
  page.typeFamily("Hack Nerd Font");
  await page.save();
  expect(page.remoteMutate).toHaveBeenCalledOnce();
  expect(page.visibleText()).not.toContain("appearanceSaveFailed");
});
