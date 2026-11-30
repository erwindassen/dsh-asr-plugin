import { describe, expect, it, vi } from "vitest";

/*
 * The seat is the root occupant of DSH's right column. What matters at this
 * boundary: a hidden column still renders the panel, the toggle and the
 * shortcut move one authority, and every composition change reaches the frame
 * as an `openRightbar`/`closeRightbar` call and nothing else.
 */

const effectBodies: Array<() => void | (() => void)> = [];
let cursor = 0;

vi.mock("react", () => ({
  useCallback: (callback: unknown) => callback,
  // Record the effect body so a flush is one render pass; the cleanups the
  // bodies return are what the test calls on unmount.
  useEffect: (effect: () => void | (() => void)) => {
    effectBodies[cursor++] = effect;
  },
  useSyncExternalStore: (_subscribe: unknown, snapshot: () => unknown) => snapshot(),
}));
vi.mock("@deepseek-ai/dsh-client-ui-primitives", () => ({
  Button: (props: Record<string, unknown>) => props,
  StateDot: () => null,
  // Pass the child through: the toggle is wrapped in a tooltip, and the test
  // asserts on the button's props.
  Tooltip: (props: { readonly children?: unknown }) => props.children,
  IconRefreshOutlineRegular: () => null,
  IconWarningOutlineRegular: () => null,
}));
vi.mock("../../src/client/panel-host.module.css", () => ({ default: {} }));
vi.mock("../../src/client/RecordingPanel.js", () => ({ RecordingPanel: (props: Record<string, unknown>) => props }));

const host = await import("../../src/client/panel-host.js");

const frame = (viewportWidth: number, canShow = true) => ({ canShow, viewportWidth, width: 420 });

function render(props: Parameters<typeof host.RecordingPanelSeat>[0]) {
  cursor = 0;
  effectBodies.length = 0;
  const tree = host.RecordingPanelSeat(props) as { props: Record<string, unknown> };
  const flush = () => effectBodies.map(effect => effect()).filter((cleanup): cleanup is () => void =>
    typeof cleanup === "function");
  return { tree, flush };
}

function face() {
  return { openRightbar: vi.fn<(track: boolean, fullscreen: boolean) => void>(), closeRightbar: vi.fn<() => void>() };
}

describe("recording panel seat", () => {
  it("renders the panel while the column is collapsed, so no panel state is lost", () => {
    const visibility = host.createPanelVisibility();
    const layout = face();
    const { tree } = render({
      frame: frame(1440), layout, visibility,
      panel: sink => ({ sink } as never),
    });
    expect(tree.props.hidden).toBe(true);
    expect(tree.props["data-recording-panel"]).toBe("closed");
    // The panel is rendered, not nulled: a collapsed column hides it.
    expect((tree.props.children as { sink: unknown }).sink).toBeTypeOf("function");
    expect(layout.openRightbar).not.toHaveBeenCalled();
    expect(layout.closeRightbar).not.toHaveBeenCalled();
  });

  it("hides rather than unmounts once opened, and keeps rendering the same panel", () => {
    const visibility = host.createPanelVisibility();
    const layout = face();
    const panel = vi.fn<(sink: unknown) => null>(() => null);
    const { tree } = render({ frame: frame(1440), layout, visibility, panel });
    expect(panel).toHaveBeenCalledTimes(1);
    const [sink] = panel.mock.calls[0] ?? [];
    expect(sink).toBeTypeOf("function");
    expect(tree.props.hidden).toBe(true);
  });

  it("opens a resizable track on a wide frame", () => {
    const visibility = host.createPanelVisibility();
    const layout = face();
    visibility.set(true);
    const { tree, flush } = render({ frame: frame(1440), layout, visibility, panel: () => null });
    const cleanups = flush();
    expect(cleanups).toHaveLength(1);
    expect(tree.props["data-recording-panel-presentation"]).toBe("track");
    expect(layout.openRightbar.mock.calls).toEqual([[true, false]]);
  });

  it("covers the frame below 1024 px and switches back when widened", () => {
    const visibility = host.createPanelVisibility();
    visibility.set(true);
    const layout = face();
    render({ frame: frame(900), layout, visibility, panel: () => null }).flush();
    expect(layout.openRightbar.mock.calls).toEqual([[false, true]]);
    render({ frame: frame(1280), layout, visibility, panel: () => null }).flush();
    expect(layout.openRightbar.mock.calls).toEqual([[false, true], [true, false]]);
  });

  it("closes through the frame when the panel closes", () => {
    const visibility = host.createPanelVisibility();
    visibility.set(true);
    const layout = face();
    const { flush } = render({ frame: frame(1440), layout, visibility, panel: () => null });
    const cleanups = flush();
    expect(layout.openRightbar.mock.calls).toEqual([[true, false]]);

    visibility.set(false);
    render({ frame: frame(1440), layout, visibility, panel: () => null }).flush();
    expect(layout.closeRightbar).toHaveBeenCalledTimes(1);
    cleanups.forEach(cleanup => cleanup());
  });

  it("releases the column when the seat unmounts", () => {
    const visibility = host.createPanelVisibility();
    visibility.set(true);
    const layout = face();
    const cleanups = render({ frame: frame(1440), layout, visibility, panel: () => null }).flush();
    expect(layout.closeRightbar).not.toHaveBeenCalled();
    cleanups.forEach(cleanup => cleanup());
    expect(layout.closeRightbar).toHaveBeenCalledTimes(1);
    // A column the panel no longer occupies is never re-opened by its release.
    expect(layout.openRightbar).toHaveBeenCalledTimes(1);
  });

  it("reports placement as the frame's own decision: one call, two flags", () => {
    const visibility = host.createPanelVisibility();
    visibility.set(true);
    const layout = face();
    render({ frame: frame(1024), layout, visibility, panel: () => null }).flush();
    // The threshold itself is pinned in panel-host.spec.ts; here the seat only
    // has to forward the decision unchanged.
    expect(layout.openRightbar.mock.calls).toEqual([[true, false]]);
  });
});

describe("recording panel toggle", () => {
  /** The button inside the toggle's tooltip wrapper. */
  function toggleButton(element: unknown): { props: Record<string, unknown> } {
    const wrapper = element as { props: Record<string, unknown> };
    return (wrapper.props.children ?? wrapper) as { props: Record<string, unknown> };
  }

  it("is icon-only, labelled for the next action, and flips the shared authority", () => {
    const visibility = host.createPanelVisibility();
    const translate = (key: string) => key;
    const closed = toggleButton(host.RecordingPanelToggle({ visibility, translate }));
    expect(closed.props["aria-label"]).toBe("panel.expand");
    expect(closed.props["aria-pressed"]).toBe(false);
    (closed.props.onClick as () => void)();
    expect(visibility.getSnapshot()).toBe(true);
    const open = toggleButton(host.RecordingPanelToggle({ visibility, translate }));
    expect(open.props["aria-label"]).toBe("panel.collapse");
    expect(open.props["aria-pressed"]).toBe(true);
    (open.props.onClick as () => void)();
    expect(visibility.getSnapshot()).toBe(false);
  });

  it("reuses the existing panel copy keys and adds none", () => {
    const keys: string[] = [];
    const visibility = host.createPanelVisibility();
    host.RecordingPanelToggle({ visibility, translate: (key: string) => { keys.push(key); return key; } });
    visibility.set(true);
    host.RecordingPanelToggle({ visibility, translate: (key: string) => { keys.push(key); return key; } });
    expect(keys).toEqual(["panel.expand", "panel.collapse"]);
  });
});

describe("the header toggle on the tab seat", () => {
  it("opens the dock's tab instead of flipping a flag the dock never reads", () => {
    // The regression: on the tab seat `toggle()` only set a local boolean, so the
    // header button looked dead. Opening must go through the dock's openTab.
    const opened: string[] = [];
    const visibility = host.createPanelVisibility(() => { opened.push("open"); });
    const translate = (key: string) => key;
    const wrapper = host.RecordingPanelToggle({ visibility, translate }) as { props: Record<string, unknown> };
    const button = (wrapper.props.children ?? wrapper) as { props: Record<string, unknown> };
    (button.props.onClick as () => void)();
    expect(opened).toEqual(["open"]);
  });
});
