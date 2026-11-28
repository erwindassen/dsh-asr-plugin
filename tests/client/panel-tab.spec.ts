import { describe, expect, it, vi } from "vitest";

// The seat module pulls the panel and the primitives in; both are stubbed so
// this file can assert which seat is chosen without a browser bundle.
vi.mock("../../src/client/RecordingPanel.js", () => ({ RecordingPanel: () => null }));
vi.mock("../../src/client/panel-host.module.css", () => ({ default: {} }));
vi.mock("@deepseek-ai/dsh-client-ui-primitives", () => ({
  Button: () => null, Tooltip: () => null, StateDot: () => null,
  IconRefreshOutlineRegular: () => null, IconWarningOutlineRegular: () => null,
}));

import {
  RECORDING_TAB_ID,
  RECORDING_TAB_KIND,
  hasTabSurface,
  readSidebarFaces,
  recordingTabDefinition,
  registerRecordingTab,
} from "../../src/client/panel-tab.js";

/*
 * The tab seat is the plugin's home in DSH's right sidebar. What matters here:
 * the definition is a page type in the extension band with a live bilingual
 * title and one guide box, the two registration stages both happen and both
 * unwind, and a host without the sidebar service is detected rather than
 * assumed.
 */

const copy = {
  title: () => "录音助手",
  guideTitle: () => "录音助手",
  guideDescription: () => "打开录音面板",
};

function ctxWith(slots?: Record<string, unknown>) {
  const surface = slots ?? {
    inject: vi.fn((_name: string, factory: () => unknown) => factory()),
    register: vi.fn(() => "registered"),
  };
  return { slots: surface } as unknown as Parameters<typeof registerRecordingTab>[0];
}

describe("sidebar face lookup", () => {
  it("finds both faces through the context's non-strict get", () => {
    const tabs = { register: vi.fn() };
    const controller = { openTab: vi.fn() };
    const get = vi.fn((name: string) => name === "sidebarRightTabs" ? tabs : name === "sidebarRight" ? controller : undefined);
    const faces = readSidebarFaces({ get } as never);
    expect(faces.tabs).toBe(tabs);
    expect(faces.controller).toBe(controller);
    expect(hasTabSurface(faces)).toBe(true);
  });

  it("reports no tab surface when the host withholds the sidebar", () => {
    const faces = readSidebarFaces({ get: () => undefined } as never);
    expect(faces).toEqual({ tabs: undefined, controller: undefined });
    expect(hasTabSurface(faces)).toBe(false);
  });

  it("survives a context whose get throws for an unknown service", () => {
    const faces = readSidebarFaces({ get: (name: string) => {
      if (name === "sidebarRightTabs") throw new Error("not provided");
      return { openTab: vi.fn() };
    } } as never);
    expect(faces.tabs).toBeUndefined();
    expect(hasTabSurface(faces)).toBe(false);
  });

  it("needs both faces: a registry alone cannot open a tab", () => {
    expect(hasTabSurface({ tabs: { register: vi.fn() }, controller: undefined })).toBe(false);
    expect(hasTabSurface({ tabs: undefined, controller: { openTab: vi.fn() } })).toBe(false);
  });
});

describe("recording tab definition", () => {
  it("is a page type in the extension band under this plugin's own id", () => {
    const definition = recordingTabDefinition(copy);
    expect(definition.id).toBe(RECORDING_TAB_ID);
    expect(definition.kind).toBe(RECORDING_TAB_KIND);
    expect(definition.priority).toBe("extension");
    // A page type recognizes no address; naming patterns would make it a resource type.
    expect(definition).not.toHaveProperty("patterns");
  });

  it("reads its title live, so a language switch reaches the chip", () => {
    let language = "zh";
    const definition = recordingTabDefinition({ ...copy, title: () => language === "zh" ? "录音助手" : "Recording assistant" });
    expect(definition.title("sidebar://dsh-asr.recording")).toBe("录音助手");
    language = "en";
    expect(definition.title("sidebar://dsh-asr.recording")).toBe("Recording assistant");
  });

  it("contributes exactly one guide box, so the panel is reachable without the toggle", () => {
    const guide = recordingTabDefinition(copy).guide;
    expect(guide).toHaveLength(1);
    expect(guide?.[0]).toMatchObject({ id: RECORDING_TAB_KIND, order: 100 });
    expect(guide?.[0]?.title()).toBe("录音助手");
    expect(guide?.[0]?.description?.()).toBe("打开录音面板");
  });
});

describe("recording tab registration", () => {
  it("registers the type and both seats under the definition id", () => {
    const register = vi.fn(() => vi.fn());
    const slots = {
      inject: vi.fn((_name: string, factory: () => unknown) => factory()),
      register: vi.fn(() => "registered"),
    };
    const body = () => null;
    registerRecordingTab(ctxWith(slots), { tabs: { register }, controller: { openTab: vi.fn() } }, copy, body);

    expect(register).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: RECORDING_TAB_ID }));
    // Body and title are keyed by the definition id, which is how the sidebar
    // routes content to this plugin's cells.
    expect(slots.register.mock.calls.map(call => (call as unknown[])[0])).toEqual([
      { name: "sidebar.right.pane.tab", key: RECORDING_TAB_ID },
      { name: "sidebar.right.pane.tab.title", key: RECORDING_TAB_ID },
    ]);
    expect(slots.register.mock.calls.map(call => (call as unknown[])[1])).
      toContain(body);
  });

  it("unwinds every stage, title first, so a reload leaves nothing behind", () => {
    const order: string[] = [];
    const register = vi.fn(() => () => order.push("type"));
    const slots = {
      inject: vi.fn((name: string, factory: () => unknown) => {
        const handle = factory();
        return () => {
          order.push(name);
          if (typeof handle === "function") (handle as () => void)();
        };
      }),
      register: vi.fn(() => () => undefined),
    };
    const dispose = registerRecordingTab(ctxWith(slots), { tabs: { register }, controller: { openTab: vi.fn() } }, copy, () => null);
    dispose();
    expect(order).toEqual(["sidebar.right.pane.tab.title", "sidebar.right.pane.tab", "type"]);
  });
});

/*
 * The fallback is a supported path, not dead code: a host that withholds the
 * sidebar service must still get a working panel in the right column.
 */
describe("seat choice", () => {
  it("takes the tab seat when the host offers the sidebar faces", async () => {
    const { seatRecordingPanel } = await import("../../src/client/panel-seat.js");
    const names: string[] = [];
    const registerTab = vi.fn(() => vi.fn());
    const openRightbar = vi.fn();
    const layout = { openRightbar, closeRightbar: vi.fn() };
    const ctx = {
      get: (name: string) => name === "sidebarRightTabs" ? { register: registerTab }
        : name === "sidebarRight" ? { openTab: vi.fn() } : undefined,
      slots: {
        inject: vi.fn((_name: string, factory: () => unknown) => factory()),
        register: vi.fn((options: { name: string }) => { names.push(options.name); return vi.fn(); }),
      },
      effect: vi.fn((factory: () => unknown) => factory()),
      layout,
      locale: { bind: () => (key: string) => key, getLocale: () => ({ active: "zh" }) },
    } as never;
    const kind = seatRecordingPanel(ctx, {
      connection: { rpc: {} } as never,
      references: {} as never,
      translate: (key: string) => key,
    });
    expect(kind).toBe("tab");
    expect(registerTab).toHaveBeenCalledOnce();
    expect(names).toContain("sidebar.right.pane.tab");
    expect(names).not.toContain("rightbar");
    // The tab seat reports no geometry at all: the dock owns the column.
    expect(openRightbar).not.toHaveBeenCalled();
    expect(layout.closeRightbar).not.toHaveBeenCalled();
  });

  it("falls back to the rightbar column when the host offers no tab surface", async () => {
    const { seatRecordingPanel } = await import("../../src/client/panel-seat.js");
    const names: string[] = [];
    const openRightbar = vi.fn();
    const ctx = {
      get: (name: string) => name === "connection" ? {} : undefined,
      slots: {
        inject: vi.fn((_name: string, factory: () => unknown) => factory()),
        register: vi.fn((options: { name: string }) => { names.push(options.name); return vi.fn(); }),
      },
      effect: vi.fn((factory: () => unknown) => factory()),
      layout: { openRightbar, closeRightbar: vi.fn() },
      locale: { bind: () => (key: string) => key, getLocale: () => ({ active: "zh" }) },
    } as never;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const kind = seatRecordingPanel(ctx, {
      connection: { rpc: {} } as never,
      references: {} as never,
      translate: (key: string) => key,
    });
    expect(kind).toBe("column");
    // The column seat is the only registration that claims the right column.
    expect(names).toContain("rightbar");
    expect(names).not.toContain("sidebar.right.pane.tab");
    expect(names).toContain("conversation.session.header.utilities");
    // It warns once so a support report names the degraded path.
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });
});
