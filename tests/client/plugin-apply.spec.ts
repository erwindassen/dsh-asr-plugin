import { describe, expect, it, vi } from "vitest";

import type { Context as ClientContext } from "@deepseek-ai/cordis";
import type { InputTriggerSource } from "@deepseek-ai/dsh-client-ui-input-trigger/client";

vi.mock("@deepseek-ai/dsh-client-ui-primitives", () => ({ Button: () => null, Switch: () => null, SettingsForm: () => null }));

import { apply, inject } from "../../src/client/index.js";

it("注册 DSH 原生 Meeting @ source、locale 与右栏录音面板", () => {
  let source: InputTriggerSource | undefined;
  const registerSource = vi.fn((value: InputTriggerSource) => {
    source = value;
    return vi.fn();
  });
  const registerLocale = vi.fn(() => vi.fn());
  const registerSlot = vi.fn((_options: { name: string; key?: string }) => vi.fn());
  const connection = { rpc: { call: vi.fn() } };
  const openRightbar = vi.fn();
  const closeRightbar = vi.fn();
  const registerShortcut = vi.fn<(definition: { id: string }) => () => void>(() => vi.fn());
  const getConfigForm = vi.fn(() => ({}));
  const registerTab = vi.fn(() => vi.fn());
  const sidebarController = { openTab: vi.fn() };
  const meetingId = "11111111-1111-4111-8111-111111111111";
  const mention = `@[产品周会](dsh-meeting:${meetingId})`;
  const scope = {};
  const sessionList = {
    byId: { "session-1": { id: "session-1", retainedBy: { mainView: 1 } } },
    current: "session-1",
    ids: ["session-1"],
    phase: "ready",
  };
  const ctx = {
    get: vi.fn((name: string, strict?: boolean) => {
      if (name === "connection") return connection;
      if (strict !== true) return undefined;
      // Cordis serves the shortcuts face through the guarded lookup; reading it
      // as a property threw and took the whole plugin down.
      if (name === "shortcuts") return { register: registerShortcut };
      if (name === "sidebarRightTabs") return { register: registerTab };
      if (name === "sidebarRight") return sidebarController;
      return undefined;
    }),
    configForms: { get: getConfigForm },
    effect: vi.fn((factory: () => unknown) => factory()),
    inputTriggers: { registerSource },
    conversation: {
      input: {
        for: vi.fn(() => ({
          state: { getSnapshot: () => ({ occurrences: [{ source: "meeting-reference", ref: mention }] }) },
        })),
      },
    },
    locale: {
      bind: vi.fn(() => (key: string) => key),
      getLocale: vi.fn(() => ({ active: "zh" })),
      getSnapshot: vi.fn(() => ({ active: "zh", locales: [], revision: 0 })),
      register: registerLocale,
      subscribe: vi.fn(() => vi.fn()),
    },
    slots: {
      inject: vi.fn((_name: string, factory: () => unknown) => factory()),
      register: registerSlot,
    },
    sessions: {
      list: { getSnapshot: () => sessionList, subscribe: () => vi.fn() },
      scope: vi.fn(() => scope),
    },
    workspaces: { list: { getSnapshot: () => ({ recentWorkspaceId: undefined }) } },
    layout: { closeRightbar, openRightbar },
    shortcuts: { register: registerShortcut },
  } as unknown as ClientContext;

  apply(ctx);

  expect(registerSlot.mock.calls[0]?.[0]).toMatchObject({
    name: "plugins.bundle.config", key: "@huliux/dsh-asr-plugin",
  });

  expect(inject).toEqual([
    "slots", "connection", "inputTriggers", "locale", "sessions", "uiWorkspace", "conversation", "configForms",
    "layout", "remote", "remote.settings",
  ]);
  expect(getConfigForm).toHaveBeenCalledExactlyOnceWith("dsh-asr");
  expect(registerLocale).toHaveBeenCalledTimes(2);
  expect(registerSource).toHaveBeenCalledOnce();
  expect(source).toMatchObject({ trigger: "@", name: "meeting-reference" });
  // With the sidebar service present the panel is a tab type there, so the
  // plugin claims no column slot; its toggle goes in the header's actions list.
  // The corner is a single slot DSH already occupies, so claiming it throws.
  expect(registerSlot.mock.calls.slice(1).map(call => call[0]?.name)).toEqual([
    "sidebar.right.pane.tab", "sidebar.right.pane.tab.title", "conversation.session.header.utilities",
  ]);
  expect(registerSlot.mock.calls.map(call => call[0]?.name)).not.toContain("conversation.session.header.corner");
  expect(registerSlot.mock.calls.map(call => call[0]?.name)).not.toContain("rightbar");
  // The chord is registered once and the floating overlay is gone.
  expect(registerSlot.mock.calls.map(call => call[0]?.name)).not.toContain("shell.overlay");
  // The recording page type is registered once, under this plugin's own id.
  expect(registerTab).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    id: "@huliux/dsh-asr-plugin/recording", kind: "dsh-asr.recording", priority: "extension",
  }));
  expect(registerShortcut).toHaveBeenCalledTimes(1);
  expect(registerShortcut.mock.calls[0]?.[0]).toMatchObject({ id: "dsh-asr.recording.toggle", regions: ["page"] });
  // Nothing has opened the column yet: a panel opens on demand or on a start.
  expect(openRightbar).not.toHaveBeenCalled();
  expect(closeRightbar).not.toHaveBeenCalled();
  expect(source?.onPick({
    candidate: { name: "产品周会", value: JSON.stringify({ meetingId, label: "产品周会" }) },
    session: { sessionId: "session-1" as never },
    position: "inline",
    via: "menu",
    action: "pick",
    span: { start: 0, end: 2, draftRev: 1 },
  })).toEqual({ text: "" });
});

describe("a host that withholds an optional service", () => {
  it("still applies when the shortcut service is absent", () => {
    // The regression this pins: reading `ctx.shortcuts` as a property throws from
    // Cordis ("cannot get property \"shortcuts\" without inject") and aborts apply,
    // which left the panel, the settings page and the tools all dead.
    const registerSlot = vi.fn((_options: { name: string }) => vi.fn());
    const registerTab = vi.fn(() => vi.fn());
    const registerLocale = vi.fn(() => vi.fn());
    const get = vi.fn((name: string, strict?: boolean) => {
      if (name === "connection") return { rpc: { call: vi.fn() } };
      if (strict !== true) return undefined;
      if (name === "sidebarRightTabs") return { register: registerTab };
      if (name === "sidebarRight") return { openTab: vi.fn() };
      return undefined;
    });
    const ctx = {
      get,
      effect: vi.fn((factory: () => unknown) => factory()),
      configForms: { get: vi.fn(() => undefined) },
      inputTriggers: { registerSource: vi.fn(() => vi.fn()) },
      conversation: { input: { for: vi.fn(() => ({ state: { getSnapshot: () => ({ occurrences: [] }) } })) } },
      locale: {
        bind: vi.fn(() => (key: string) => key),
        getLocale: vi.fn(() => ({ active: "en" })),
        getSnapshot: vi.fn(() => ({ active: "en", locales: [], revision: 0 })),
        register: registerLocale,
        subscribe: vi.fn(() => vi.fn()),
      },
      slots: { inject: vi.fn((_name: string, factory: () => unknown) => factory()), register: registerSlot },
      sessions: {
        list: { getSnapshot: () => ({ byId: {}, current: undefined, ids: [], phase: "ready" }), subscribe: () => vi.fn() },
        scope: vi.fn(() => undefined),
      },
      workspaces: { list: { getSnapshot: () => ({ recentWorkspaceId: undefined }) } },
      layout: { closeRightbar: vi.fn(), openRightbar: vi.fn() },
    } as unknown as ClientContext;

    expect(() => apply(ctx)).not.toThrow();
    // The panel still seats itself; only the chord is missing.
    expect(registerTab).toHaveBeenCalledTimes(1);
    expect(registerSlot.mock.calls.map(call => call[0]?.name)).toContain("sidebar.right.pane.tab");
  });
});
