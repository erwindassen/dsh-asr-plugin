import { describe, expect, it, vi } from "vitest";

import { loadRegisteredClientModule, registeredClientModule } from "../helpers/client-module-loader.js";
import type { SlotCore as SlotCoreType } from "@deepseek-ai/dsh-client-ui-slots/client";
import "@deepseek-ai/dsh-client-ui-slots/client";

// The seat renders the real panel; only the registry under test is real here.
vi.mock("../../src/client/RecordingPanel.js", () => ({ RecordingPanel: () => null }));
vi.mock("../../src/client/panel-host.module.css", () => ({ default: {} }));
vi.mock("@deepseek-ai/dsh-client-ui-primitives", () => ({
  Button: () => null, Tooltip: () => null, StateDot: () => null,
  IconRefreshOutlineRegular: () => null, IconWarningOutlineRegular: () => null,
}));

import type { Context as ClientContext } from "@deepseek-ai/cordis";

import { seatRecordingPanel } from "../../src/client/panel-seat.js";

const SlotCore = loadRegisteredClientModule("@deepseek-ai/dsh-client-ui-slots").SlotCore as
  new () => SlotCoreType;
if (registeredClientModule("@deepseek-ai/dsh-client-ui-slots") === undefined) throw new Error("ui-slots client module missing");

/**
 * The real DSH slot registry, declared the way dsh-client-ui-conversation
 * declares its session header, with its corner already taken by DSH's own
 * column expand control.
 */
function conversationHost(): SlotCoreType {
  const core = new SlotCore();
  // The registry enforces "declared children must be rendered", so the host
  // component is cast rather than modelled.
  core.register({
    name: "root",
    children: {
      "conversation.session.header.corner": { kind: "single", scope: "session" },
      "conversation.session.header.actions": { kind: "list", scope: "session" },
      "conversation.session.header.utilities": { kind: "list", scope: "session" },
      // The dock's column seat; it also declares the pane seats under it.
      rightbar: { kind: "single", scope: "session" },
      "rightbar.session": { kind: "single", scope: "session" },
    },
  } as never, (() => null) as never);
  // What DSH itself seats: exactly one entry at priority 0.
  core.register({ name: "conversation.session.header.corner", priority: 0 }, () => null);
  // The sidebar dock's pane seats, declared the way its `rightbar.session`
  // entry declares them.
  core.register({
    name: "rightbar.session",
    children: {
      "sidebar.right.pane.tab": { kind: "keyed", scope: "session" },
      "sidebar.right.pane.tab.title": { kind: "keyed", scope: "session" },
    },
  } as never, (() => null) as never);
  return core;
}

/** A client context whose slot face is the real registry, not a stub. */
function contextFor(core: SlotCoreType): ClientContext {
  const slots = {
    inject: (_name: string, factory: () => unknown) => factory(),
    register: (options: { name: string }, component: unknown) => {
      core.register(options as never, component as never);
      return vi.fn();
    },
  };
  const services: Record<string, unknown> = {
    slots,
    locale: { bind: () => (key: string) => key },
    sessions: { list: { getSnapshot: () => ({ byId: {}, current: undefined, ids: [], phase: "ready" }), subscribe: () => vi.fn() }, scope: () => undefined },
  };
  return {
    get: (name: string, strict?: boolean) => (strict === true ? services[name] : undefined),
    effect: (factory: () => unknown) => factory(),
    slots,
  } as unknown as ClientContext;
}

function seat(ctx: ClientContext): unknown {
  return seatRecordingPanel(ctx, {
    connection: { rpc: { call: vi.fn() } } as never,
    references: { dispose: vi.fn() } as never,
    translate: (key: string) => key,
  });
}

describe("seating the panel in the real slot registry", () => {
  it("seats its toggle without colliding with DSH's own header slot", () => {
    const core = conversationHost();
    // The column seat, because this context offers no sidebar-right faces.
    expect(() => seat(contextFor(core))).not.toThrow();
    // The toggle sits in `utilities`, which DSH renders next to the corner slot
    // holding its own panel button; the corner keeps exactly DSH's entry.
    const utilities = core.entriesOfSlot("conversation.session.header.utilities" as never);
    expect(utilities.length).toBe(1);
    expect(core.entriesOfSlot("conversation.session.header.corner" as never).length).toBe(1);
  });

  it("seats its toggle on the tab seat too", () => {
    const core = conversationHost();
    // The shipped path: DSH's sidebar-right tab registry plus its controller.
    const tabs = { register: vi.fn(() => vi.fn()) };
    const controller = { openTab: vi.fn() };
    const services: Record<string, unknown> = {
      slots: {
        inject: (_name: string, factory: () => unknown) => factory(),
        register: (options: { name: string }, component: unknown) => {
          core.register(options as never, component as never);
          return vi.fn();
        },
      },
      sidebarRightTabs: tabs,
      sidebarRight: controller,
      locale: { bind: () => (key: string) => key },
      sessions: { list: { getSnapshot: () => ({ byId: {}, current: undefined, ids: [], phase: "ready" }), subscribe: () => vi.fn() }, scope: () => undefined },
    };
    const ctx = {
      get: (name: string, strict?: boolean) => (strict === true ? services[name] : undefined),
      effect: (factory: () => unknown) => factory(),
      slots: services.slots,
      locale: services.locale,
    } as unknown as ClientContext;
    expect(seat(ctx)).toBe("tab");
    expect(tabs.register).toHaveBeenCalledTimes(1);
    // The dock owns the pane; the plugin only files a tab type with it.
    // DSH's own corner entry is untouched.
    expect(core.entriesOfSlot("conversation.session.header.corner" as never).length).toBe(1);
  });

  it("would have collided had the toggle claimed the single corner slot", () => {
    const core = conversationHost();
    // This is the failure the shipped 0.2.0-fork.16 hit: a second registration
    // in a single slot at the priority DSH already used.
    expect(() => core.register({ name: "conversation.session.header.corner" }, () => null))
      .toThrow(/single slot "conversation\.session\.header\.corner" already has a registration/);
  });
});
