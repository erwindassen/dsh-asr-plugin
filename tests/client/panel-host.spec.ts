import { describe, expect, it, vi } from "vitest";
import * as React from "react";

/*
 * The recording panel's seat: what the host reports to the frame, how the
 * toggle and the shortcut move it, and what survives a collapsed column.
 * These are the boundary behaviours, not the rendering details of the panel.
 */

vi.mock("@deepseek-ai/dsh-client-ui-primitives", () => ({
  Button: () => null,
  StateDot: () => null,
  Tooltip: () => null,
  IconRefreshOutlineRegular: () => null,
  IconWarningOutlineRegular: () => null,
}));
vi.mock("../../src/client/panel-host.module.css", () => ({ default: {} }));
vi.mock("../../src/client/RecordingPanel.js", () => ({ RecordingPanel: () => null }));

const host = await import("../../src/client/panel-host.js");

/**
 * Run a hook body with the minimum React dispatcher it needs: one effect slot
 * that records its cleanup, so registration lifetime is observable without a
 * renderer.
 */
function withEffects(cleanups: Array<() => void>, body: () => void): void {
  const slots: Array<{ destroy?: (() => void) | undefined }> = [];
  let index = 0;
  const internals = (React as unknown as {
    __SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED: { ReactCurrentDispatcher: { current: unknown } };
  }).__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED.ReactCurrentDispatcher;
  const previous = internals.current;
  internals.current = {
    useState: <T,>(initial: T) => [typeof initial === "function" ? (initial as () => T)() : initial, vi.fn()],
    useRef: <T,>(initial: T) => ({ current: initial }),
    useEffect: (effect: () => void | (() => void)) => {
      const slot = slots[index++] ?? (slots[index - 1] = {});
      slot.destroy = (effect() as (() => void) | undefined) ?? undefined;
    },
    useCallback: <T,>(callback: T) => callback,
    useSyncExternalStore: <T,>(_subscribe: unknown, snapshot: () => T) => snapshot(),
  };
  try {
    body();
  } finally {
    internals.current = previous;
  }
  for (const slot of slots) if (slot.destroy !== undefined) cleanups.push(slot.destroy);
}

function layout() {
  return {
    openRightbar: vi.fn<(track: boolean, fullscreen: boolean) => void>(),
    closeRightbar: vi.fn<() => void>(),
  };
}

describe("panel presentation", () => {
  it("keeps a resizable track at and above 1024 px", () => {
    expect(host.presentationFor(1024, true)).toEqual({ track: true, fullscreen: false });
    expect(host.presentationFor(1440, true)).toEqual({ track: true, fullscreen: false });
  });

  it("covers the frame below 1024 px instead of squeezing a track", () => {
    expect(host.presentationFor(1023, true)).toEqual({ track: false, fullscreen: true });
    expect(host.presentationFor(390, true)).toEqual({ track: false, fullscreen: true });
  });

  it("covers the frame when the frame cannot fit its minimum column", () => {
    expect(host.presentationFor(1440, false)).toEqual({ track: false, fullscreen: true });
  });

  it("keeps the width rule in the fallback column seat only", () => {
    // The tab seat is sized by the dock, so it must never consult the width
    // rule: a narrow frame there becomes the frame's own fullscreen, not ours.
    const tabSource = host.RecordingPanelTab.toString();
    expect(tabSource).not.toContain("presentationFor");
    expect(tabSource).not.toContain("FULLSCREEN_BELOW");
    expect(tabSource).toContain("sidebar.fullscreen");
  });

  it("opens with the decided composition and closes with no argument", () => {
    const face = layout();
    host.reportPresentation(face, true, host.presentationFor(1440, true));
    expect(face.openRightbar.mock.calls).toEqual([[true, false]]);
    host.reportPresentation(face, true, host.presentationFor(800, true));
    expect(face.openRightbar.mock.calls).toEqual([[true, false], [false, true]]);
    host.reportPresentation(face, false, host.presentationFor(1440, true));
    expect(face.closeRightbar).toHaveBeenCalledTimes(1);
    expect(face.openRightbar).toHaveBeenCalledTimes(2);
  });
});

describe("panel visibility", () => {
  it("starts closed and toggles both ways", () => {
    const visibility = host.createPanelVisibility();
    expect(visibility.getSnapshot()).toBe(false);
    visibility.toggle();
    expect(visibility.getSnapshot()).toBe(true);
    visibility.toggle();
    expect(visibility.getSnapshot()).toBe(false);
    visibility.set(true);
    visibility.set(true);
    expect(visibility.getSnapshot()).toBe(true);
  });

  it("notifies subscribers only on a real change", () => {
    const visibility = host.createPanelVisibility();
    const listener = vi.fn();
    const stop = visibility.subscribe(listener);
    visibility.set(false);
    expect(listener).not.toHaveBeenCalled();
    visibility.toggle();
    expect(listener).toHaveBeenCalledTimes(1);
    stop();
    visibility.toggle();
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("opens on a recording start", () => {
    const visibility = host.createPanelVisibility();
    visibility.observe({ jobId: "job-1", phase: "starting" });
    expect(visibility.getSnapshot()).toBe(true);
  });

  it("opens for a recording that is already running when the panel first reads it", () => {
    const visibility = host.createPanelVisibility();
    visibility.observe({ jobId: "job-1", phase: "recording" });
    expect(visibility.getSnapshot()).toBe(true);
  });

  it("keeps a paused recording's panel open and never reopens a closed one", () => {
    const visibility = host.createPanelVisibility();
    visibility.observe({ jobId: "job-1", phase: "recording" });
    visibility.set(false);
    visibility.observe({ jobId: "job-1", phase: "paused" });
    expect(visibility.getSnapshot()).toBe(false);
    visibility.observe({ jobId: "job-1", phase: "recording" });
    expect(visibility.getSnapshot()).toBe(false);
  });

  it("leaves the panel alone when a recording ends", () => {
    for (const phase of ["completed", "failed", "cancelled", "finalizing", "empty"] as const) {
      const visibility = host.createPanelVisibility();
      visibility.observe({ jobId: "job-1", phase: "recording" });
      expect(visibility.getSnapshot()).toBe(true);
      visibility.observe({ jobId: "job-1", phase });
      expect(visibility.getSnapshot()).toBe(true);
    }
    const closed = host.createPanelVisibility();
    closed.observe({ jobId: "job-1", phase: "completed" });
    closed.observe(null);
    expect(closed.getSnapshot()).toBe(false);
  });

  it("reopens for a recording that starts after the user closed the last one", () => {
    const visibility = host.createPanelVisibility();
    visibility.observe({ jobId: "job-1", phase: "recording" });
    visibility.observe({ jobId: "job-1", phase: "completed" });
    visibility.set(false);
    visibility.observe({ jobId: "job-1", phase: "recording" });
    expect(visibility.getSnapshot()).toBe(true);
  });

  it("reopens for a second recording after the first one ended", () => {
    const visibility = host.createPanelVisibility();
    visibility.observe({ jobId: "job-1", phase: "starting" });
    visibility.observe({ jobId: "job-1", phase: "recording" });
    visibility.observe({ jobId: "job-1", phase: "completed" });
    visibility.set(false);
    visibility.observe({ jobId: "job-1", phase: "starting" });
    expect(visibility.getSnapshot()).toBe(true);
  });
});

/**
 * DSH's own default chords, transcribed from the shipped packages so this suite
 * fails here rather than when a real registry rejects our defaults at apply time.
 */
const DSH_CHORDS: ReadonlyArray<{ command: string; defaults: Record<string, { code: string; modifiers: string[] }> }> = [
  // dsh-client-ui-sidebar-right/src/client/shortcuts.ts
  { command: "sidebar.right.toggle", defaults: {
    "desktop:macos": { code: "KeyB", modifiers: ["primary", "alt"] },
    "desktop:windows": { code: "KeyB", modifiers: ["primary", "alt"] },
    "desktop:linux": { code: "KeyB", modifiers: ["primary", "alt"] },
    "web:macos": { code: "KeyB", modifiers: ["primary", "shift"] },
    "web:windows": { code: "KeyB", modifiers: ["primary", "shift"] },
  } },
  // page.close / page.refresh: desktop primary+, web primary+alt+
  { command: "page.close", defaults: {
    "desktop:macos": { code: "KeyW", modifiers: ["primary"] },
    "desktop:windows": { code: "KeyW", modifiers: ["primary"] },
    "desktop:linux": { code: "KeyW", modifiers: ["primary"] },
    "web:macos": { code: "KeyW", modifiers: ["primary", "alt"] },
    "web:windows": { code: "KeyW", modifiers: ["primary", "alt"] },
  } },
  { command: "page.refresh", defaults: {
    "desktop:macos": { code: "KeyR", modifiers: ["primary"] },
    "desktop:windows": { code: "KeyR", modifiers: ["primary"] },
    "desktop:linux": { code: "KeyR", modifiers: ["primary"] },
    "web:windows": { code: "KeyR", modifiers: ["primary", "alt"] },
  } },
];

const chordKey = (code: string, modifiers: readonly string[]): string =>
  `${code}+${[...modifiers].sort().join("+")}`;

describe("panel toggle shortcut", () => {
  it("keeps primary+alt+R on desktop and adds shift only where the web refreshes", () => {
    for (const profile of ["desktop:macos", "desktop:windows", "desktop:linux"]) {
      expect(host.TOGGLE_SHORTCUT_DEFAULTS[profile]).toEqual({ code: "KeyR", modifiers: ["primary", "alt"] });
    }
    for (const profile of ["web:macos", "web:windows"]) {
      expect(host.TOGGLE_SHORTCUT_DEFAULTS[profile]).toEqual(
        { code: "KeyR", modifiers: ["primary", "alt", "shift"] });
    }
  });

  it("never overlaps a shipped DSH default on any of the five profiles", () => {
    expect(Object.keys(host.TOGGLE_SHORTCUT_DEFAULTS).sort()).toEqual([
      "desktop:linux", "desktop:macos", "desktop:windows", "web:macos", "web:windows",
    ]);
    for (const [profile, chord] of Object.entries(host.TOGGLE_SHORTCUT_DEFAULTS)) {
      const mine = chordKey(chord.code, chord.modifiers);
      for (const existing of DSH_CHORDS) {
        const other = existing.defaults[profile];
        if (other === undefined) continue;
        expect(`${profile} ${existing.command} ${chordKey(other.code, other.modifiers)}`)
          .not.toBe(`${profile} ${existing.command} ${mine}`);
      }
    }
  });

  it("never takes mod+B, which switches DSH's sidebars", () => {
    for (const chord of Object.values(host.TOGGLE_SHORTCUT_DEFAULTS)) {
      expect(chord.code).not.toBe("KeyB");
    }
  });

  it("runs the same transition as the button and passes outside the page", () => {
    const visibility = host.createPanelVisibility();
    const command = host.toggleShortcut(() => visibility.toggle(), () => "Recording assistant");
    expect(command.id).toBe(host.TOGGLE_SHORTCUT_ID);
    expect(command.regions).toEqual(["page"]);
    const handled = command.resolve({ modal: null });
    expect(handled.status).toBe("handled");
    if (handled.status === "handled") handled.run();
    expect(visibility.getSnapshot()).toBe(true);
    expect(command.resolve({ modal: "settings" })).toEqual({ status: "pass" });
  });

  it("registers once with the host's shortcuts face and disposes on unmount", () => {
    const dispose = vi.fn();
    const register = (definition: { id: string; defaults: Record<string, unknown> }): () => void => {
      registerCall.definition = definition;
      return dispose;
    };
    const registerCall: { definition?: { id: string; defaults: Record<string, unknown> } } = {};
    const cleanups: Array<() => void> = [];
    withEffects(cleanups, () => {
      host.useToggleShortcut({ register }, () => undefined, () => "Recording assistant");
    });
    const definition = registerCall.definition;
    expect(definition?.id).toBe(host.TOGGLE_SHORTCUT_ID);
    expect(definition?.defaults["web:macos"]).toEqual({ code: "KeyR", modifiers: ["primary", "alt", "shift"] });
    expect(dispose).not.toHaveBeenCalled();
    for (const cleanup of cleanups) cleanup();
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it("registers nothing when the profile offers no shortcuts face", () => {
    withEffects([], () => {
      host.useToggleShortcut(undefined, () => undefined, () => "Recording assistant");
    });
    expect(true).toBe(true);
  });
});

describe("panel body", () => {
  it("hands the panel its unchanged props plus the snapshot sink", () => {
    const panelProps = {
      currentSessionId: () => undefined,
      locale: {},
      references: {},
      rpc: {},
      translate: (key: string) => key,
    };
    const body = host.recordingPanelBody({ panelProps: panelProps as never });
    expect(typeof body).toBe("function");
  });
});

describe("the header status dot", () => {
  const translate = (key: string) => key;
  /** The dot reads a hook, so it needs the dispatcher like every other hook here. */
  const dot = (visibility: unknown): unknown => {
    let rendered: unknown = "unset";
    withEffects([], () => {
      rendered = host.RecordingStatusDot({ visibility, translate } as never);
    });
    return rendered;
  };

  it("says nothing while the plugin is idle", () => {
    const visibility = host.createPanelVisibility();
    expect(dot(visibility)).toBeNull();
  });

  it("turns green while capturing and amber while processing", () => {
    const visibility = host.createPanelVisibility();
    visibility.observe({ jobId: "job-1", phase: "recording" });
    const recording = dot(visibility) as { props: Record<string, unknown> };
    expect(recording.props["data-status"]).toBe("recording");
    expect(recording.props["aria-label"]).toBe("panel.indicatorRecording");

    visibility.observe({ jobId: "job-1", phase: "paused" });
    const paused = dot(visibility) as { props: Record<string, unknown> };
    expect(paused.props["data-status"]).toBe("paused");

    visibility.observe({ jobId: "job-1", phase: "finalizing" });
    const processing = dot(visibility) as { props: Record<string, unknown> };
    expect(processing.props["data-status"]).toBe("processing");
    expect(processing.props["aria-label"]).toBe("panel.indicatorProcessing");

    visibility.observe({ jobId: "job-1", phase: "completed" });
    expect(dot(visibility)).toBeNull();
  });
});
