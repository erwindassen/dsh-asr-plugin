import { createElement, isValidElement, type ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ConfigPageForm } from "@deepseek-ai/dsh-client-ui-plugin-manager/client";
import type { ClientConnectionRpc } from "@deepseek-ai/dsh-client-connection/client";
import type { AppleSpeechLocaleStatus } from "../../src/apple-speech/locale-contract.js";

const hooks = vi.hoisted(() => ({
  cells: [] as unknown[], cursor: 0, effects: [] as Array<() => (() => void)>, cleanups: [] as Array<() => void>,
}));
vi.mock("react", async original => ({ ...await original<typeof import("react")>(),
  useEffect: (effect: () => (() => void)) => hooks.effects.push(effect),
  useState: (initial: unknown) => {
    const index = hooks.cursor++;
    if (!(index in hooks.cells)) hooks.cells[index] = initial;
    return [hooks.cells[index], (value: unknown) => {
      hooks.cells[index] = typeof value === "function" ? (value as (current: unknown) => unknown)(hooks.cells[index]) : value;
    }];
  },
}));
vi.mock("@deepseek-ai/dsh-client-ui-primitives", () => ({
  Button: (props: object) => createElement("button", props),
  StateDot: () => null,
  Tag: ({ children }: { children: ReactNode }) => children,
}));
import { AppleSpeechSettings, appleInstallErrorKey, appleLocaleLabel } from "../../src/client/AppleSpeechSettings.js";

interface NodeProps {
  children?: ReactNode; onClick?: () => void; disabled?: boolean; title?: string; value?: string; max?: number | string;
  onChange?: (event: { target: { value: string } }) => void;
}
function flatten(node: ReactNode): Array<{ type: unknown; props: NodeProps }> {
  if (Array.isArray(node)) return node.flatMap(flatten);
  if (node === null || node === undefined || typeof node === "boolean") return [];
  if (!isValidElement<NodeProps>(node)) return [];
  if (typeof node.type === "function") return flatten((node.type as (props: NodeProps) => ReactNode)(node.props));
  return [{ type: node.type, props: node.props }, ...flatten(node.props.children)];
}
function text(node: ReactNode): string {
  if (Array.isArray(node)) return node.map(text).join(" ");
  if (typeof node === "string" || typeof node === "number") return String(node);
  return isValidElement<NodeProps>(node) ? text(node.props.children) : "";
}
const flush = async (turns = 8) => { for (let i = 0; i < turns; i++) await Promise.resolve(); };

const readyStatus: AppleSpeechLocaleStatus = {
  available: true, reason: null, osVersion: "26.0", osBuild: "25A123",
  locales: [
    { identifier: "en_US", installed: true, qualified: true },
    { identifier: "zh_CN", installed: false, qualified: true },
  ],
  install: null,
};

function harness(options: { value?: Record<string, unknown>; models?: unknown; mutate?: ReturnType<typeof vi.fn>;
  rpc?: ClientConnectionRpc } = {}) {
  const mutate = options.mutate ?? vi.fn(async () => true);
  const form = {
    state: { writable: true, status: "ready", revision: 7, value: options.value ?? { asr_engine: "apple", apple_speech_locale: "" } },
    mutate,
  } as unknown as ConfigPageForm;
  const render = () => {
    hooks.cursor = 0;
    return flatten(createElement(AppleSpeechSettings, {
      form, rpc: options.rpc ?? {} as ClientConnectionRpc,
      t: key => key, models: (options.models ?? null) as never,
    }));
  };
  const visibleText = () => render().map(node => text(node.props.children)).join(" ");
  const button = (label: string) => render().find(node => node.type === "button" && text(node.props.children).trim() === label);
  const runEffect = () => {
    render();
    for (const cleanup of hooks.cleanups.splice(0)) cleanup();
    const cleanup = hooks.effects.at(-1)!();
    hooks.cleanups.push(cleanup);
    return cleanup;
  };
  return { render, visibleText, button, runEffect, mutate, form };
}
beforeEach(() => { hooks.cells = []; hooks.cursor = 0; hooks.effects = []; hooks.cleanups = []; });
afterEach(() => { for (const cleanup of hooks.cleanups.splice(0)) cleanup(); vi.useRealTimers(); });

it("stays hidden unless Apple is selected or the runtime is available", () => {
  const hidden = harness({ value: { asr_engine: "paraformer", apple_speech_locale: "" } });
  expect(hidden.render()).toEqual([]);
  const available = harness({
    value: { asr_engine: "paraformer", apple_speech_locale: "" },
    models: { apple: { available: true } },
  });
  expect(text(available.render().map(node => node.props.children))).toContain("appleSpeech");
});

it("shows the runtime reason when Apple is selected on an unsupported system", async () => {
  const call = vi.fn(async () => ({ ok: true, value: { ...readyStatus, available: false, reason: "OS_UNSUPPORTED", locales: [] } }));
  const screen = harness({ rpc: { call } as unknown as ClientConnectionRpc });
  expect(screen.visibleText()).toContain("appleLoading");
  screen.runEffect();
  await flush();
  expect(screen.visibleText()).toContain("appleUnsupportedOs");
  expect(call).toHaveBeenCalledWith("/api", "dsh-asr-recording/apple-speech/locales", {}, expect.any(AbortSignal));
});

it("lists locales, offers installation for missing ones and saves the selected locale with its revision fence", async () => {
  const call = vi.fn(async () => ({ ok: true, value: readyStatus }));
  const screen = harness({ rpc: { call } as unknown as ClientConnectionRpc });
  screen.runEffect();
  await flush();
  const show = screen.visibleText();
  expect(show).toContain("appleLocaleEn");
  expect(show).toContain("appleLocaleZh");
  expect(show).toContain("appleLocaleInstalled");
  expect(show).toContain("appleLocaleNotInstalled");
  expect(screen.button("appleInstall")?.props.disabled).toBe(false);
  expect(screen.button("save")?.props.disabled).toBe(true);

  const select = screen.render().find(node => node.type === "select")!;
  expect(select.props.value).toBe("");
  select.props.onChange!({ target: { value: "zh_CN" } });
  expect(screen.button("save")?.props.disabled).toBe(false);
  screen.button("save")!.props.onClick!();
  await flush();
  expect(screen.mutate).toHaveBeenCalledWith(
    [{ op: "set", path: ["apple_speech_locale"], value: "zh_CN" }], 7,
  );
  expect(screen.visibleText()).not.toContain("appleSaveFailed");
});

it("reports save conflicts and failures without clearing the draft", async () => {
  const call = vi.fn(async () => ({ ok: true, value: readyStatus }));
  const conflict = harness({ rpc: { call, } as unknown as ClientConnectionRpc, mutate: vi.fn(async () => false) });
  conflict.runEffect();
  await flush();
  conflict.render().find(node => node.type === "select")!.props.onChange!({ target: { value: "zh_CN" } });
  conflict.button("save")!.props.onClick!();
  await flush();
  expect(conflict.visibleText()).toContain("conflict");
  expect(conflict.render().find(node => node.type === "select")!.props.value).toBe("zh_CN");

  hooks.cells = []; hooks.cursor = 0; hooks.effects = []; hooks.cleanups = [];
  const failure = harness({ rpc: { call } as unknown as ClientConnectionRpc, mutate: vi.fn(async () => { throw new Error("offline"); }) });
  failure.runEffect();
  await flush();
  failure.render().find(node => node.type === "select")!.props.onChange!({ target: { value: "zh_CN" } });
  failure.button("save")!.props.onClick!();
  await flush();
  expect(failure.visibleText()).toContain("appleSaveFailed");
  expect(failure.render().find(node => node.type === "select")!.props.value).toBe("zh_CN");
});

it("streams installer progress from status polling, disables concurrent actions and marks the locale installed on completion", async () => {
  vi.useFakeTimers();
  let finish!: (value: unknown) => void;
  const installResponse = new Promise(resolve => { finish = resolve; });
  let installerStarted = false;
  const call = vi.fn(async (_scope: string, method: string) => {
    if (method === "dsh-asr-recording/apple-speech/install") {
      installerStarted = true;
      return installResponse;
    }
    return { ok: true, value: installerStarted
      ? { ...readyStatus, install: { locale: "zh_CN", fractionCompleted: 0.42 } }
      : readyStatus };
  });
  const screen = harness({ rpc: { call } as unknown as ClientConnectionRpc });
  screen.runEffect();
  await flush();
  screen.button("appleInstall")!.props.onClick!();
  await flush();
  expect(call).toHaveBeenCalledWith("/api", "dsh-asr-recording/apple-speech/install", { locale: "zh_CN" }, undefined);
  expect(screen.visibleText()).toContain("appleInstalling");
  screen.runEffect();
  await flush();
  const progress = screen.render().find(node => node.type === "progress")!;
  expect(progress.props.value).toBe(42);
  expect(progress.props.max).toBe(100);
  expect(screen.button("appleInstall")?.props.disabled).toBe(true);
  expect(screen.button("save")?.props.disabled).toBe(true);

  finish({ ok: true, value: { locale: "zh_CN", installed: true } });
  await flush();
  expect(screen.visibleText()).not.toContain("appleInstalling");
  const select = screen.render().find(node => node.type === "select")!;
  expect(screen.button("appleInstall")).toBeUndefined();
  expect(select.props.disabled).toBe(false);
  const option = flatten(select.props.children).find(node => node.type === "option" && node.props.value === "zh_CN")!;
  expect(option.props.disabled).toBe(false);
  expect(screen.mutate).not.toHaveBeenCalled();
});

it("maps install failures to localized messages while keeping the error code title", async () => {
  const call = vi.fn(async (_scope: string, method: string) => method.endsWith("/install")
    ? { ok: false, error: { code: "internal", message: "INSTALL_IN_PROGRESS" } }
    : { ok: true, value: readyStatus });
  const screen = harness({ rpc: { call } as unknown as ClientConnectionRpc });
  screen.runEffect();
  await flush();
  screen.button("appleInstall")!.props.onClick!();
  await flush();
  const rendered = screen.render();
  const error = rendered.find(node => node.props.title === "INSTALL_IN_PROGRESS")!;
  expect(text(error.props.children)).toContain("appleInstallInProgress");
  expect(screen.button("appleInstall")?.props.disabled).toBe(false);
});

it("maps every documented install error code and formats locale labels", () => {
  expect(appleLocaleLabel("en_US", key => key)).toBe("appleLocaleEn");
  expect(appleLocaleLabel("zh_CN", key => key)).toBe("appleLocaleZh");
  expect(appleLocaleLabel("ja_JP", key => key)).toBe("ja_JP");
  expect(appleInstallErrorKey("LOCALE_NOT_ALLOWED")).toBe("appleInstallNotAllowed");
  expect(appleInstallErrorKey("LOCALE_UNAVAILABLE")).toBe("appleLocaleUnavailable");
  expect(appleInstallErrorKey("UNSUPPORTED_OS")).toBe("appleUnsupportedOs");
  expect(appleInstallErrorKey("INSTALL_REQUEST_FAILED")).toBe("appleInstallRequestFailed");
  expect(appleInstallErrorKey("INSTALL_NOT_COMPLETED")).toBe("appleInstallNotCompleted");
  expect(appleInstallErrorKey("INSTALL_ABORTED")).toBe("appleInstallAborted");
  expect(appleInstallErrorKey("INSTALL_TIMEOUT")).toBe("appleInstallTimeout");
  expect(appleInstallErrorKey("INSTALL_FAILED")).toBe("appleInstallFailed");
  expect(appleInstallErrorKey("SOMETHING_ELSE")).toBe("appleInstallFailed");
});
