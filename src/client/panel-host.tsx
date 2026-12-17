import { useCallback, useEffect, useSyncExternalStore, type ReactNode } from "react";
import { Button, Tooltip } from "@deepseek-ai/dsh-client-ui-primitives";
import type { RecordingRpcView } from "../recording/rpc-contract.js";
import type { MeetingReferenceLocaleKey } from "./meeting-reference-locales.js";
import { RecordingPanel as RecordingAssistant } from "./RecordingPanel.js";
import { panelToggleIconPath } from "./recording-icon-assets.js";
import styles from "./panel-host.module.css";

/*
 * The recording panel's seat is DSH's right column, not a floating surface.
 * The host owns the panel's shown state and reports the matching composition to
 * the frame through `ctx.layout`; DSH places the track and draws its own resize
 * handle. The panel stays mounted while the column is collapsed — a collapsed
 * column is a hidden one — so collapsing loses no panel state, and capture keeps
 * running because visibility never touches it.
 */

/** What the frame reports to the right column's occupant. */
export interface RecordingPanelFrame {
  /** Resolved normal column width in px; zero while the frame cannot fit one. */
  readonly width: number;
  /** Current frame width in px. */
  readonly viewportWidth: number;
  /** Whether a normal column can keep its minimum width beside the centre. */
  readonly canShow: boolean;
}

/** The layout service face the host uses; the rest of `ctx.layout` stays DSH's business. */
export interface PresentationLayout {
  openRightbar(track: boolean, fullscreen: boolean): void;
  closeRightbar(): void;
}

/**
 * Below this frame width the fallback column covers the frame instead of taking
 * a track. It applies to the column seat only: a sidebar tab is sized by the
 * dock, which applies the frame's own fullscreen rule, so the tab seat reports
 * no width at all.
 */
export const FULLSCREEN_BELOW = 1024;

/** The composition the panel asks the frame for. */
export interface Presentation {
  /** The frame reserves a normal column and draws its own resize handle. */
  readonly track: boolean;
  /** The panel covers the frame; no normal track is drawn for it. */
  readonly fullscreen: boolean;
}

/**
 * Decide the composition for one frame width in the fallback column seat. A
 * track needs room beside the centre; below that, or whenever the frame cannot
 * fit its minimum column, the panel covers the frame rather than becoming a
 * squeezed sliver. The tab seat never calls this.
 * @param viewportWidth - the frame's current width in px.
 * @param canShow - whether the frame can keep its minimum column width.
 */
export function presentationFor(viewportWidth: number, canShow = true): Presentation {
  const fullscreen = viewportWidth < FULLSCREEN_BELOW || !canShow;
  return { fullscreen, track: !fullscreen };
}

/**
 * Report the panel's composition to the frame. Re-opening is re-reported on
 * every change so a narrowed frame becomes a fullscreen cover and a widened one
 * returns to a track; nothing here closes the panel on its own.
 * @param layout - the layout service face.
 * @param shown - whether the panel is open.
 * @param presentation - the composition decided for the current frame.
 */
export function reportPresentation(layout: PresentationLayout, shown: boolean, presentation: Presentation): void {
  if (!shown) {
    layout.closeRightbar();
    return;
  }
  layout.openRightbar(presentation.track, presentation.fullscreen);
}

/** The phases during which a meeting is in progress; a paused one is still open. */
const ACTIVE_PHASES: ReadonlySet<string> = new Set(["starting", "recording", "paused"]);

/** The part of a snapshot the host cares about. */
/** What the header indicator needs: the capture phase and the running job. */
export type PanelSnapshot = Pick<RecordingRpcView, "jobId" | "phase"> | null;

/**
 * Whether capture is in progress. The panel offers itself while this holds; once
 * it stops, the panel stays exactly as the user left it.
 * @param view - the latest panel snapshot, or null before the first read.
 * @returns whether a recording is starting, running or paused.
 */
export function phaseIsActive(view: PanelSnapshot): boolean {
  return view !== null && ACTIVE_PHASES.has(view.phase);
}

/** What the dot in the conversation header says. */
export type PanelIndicator = "off" | "recording" | "paused" | "processing";

/**
 * The dot's state: green while audio is being captured, amber while the meeting
 * is being transcribed or ingested, nothing otherwise.
 * @param view - the panel's latest snapshot.
 * @returns which dot to paint.
 */
export function panelIndicator(view: PanelSnapshot): PanelIndicator {
  if (view === null) return "off";
  if (view.phase === "recording") return "recording";
  if (view.phase === "paused") return "paused";
  // A finishing or running transcription keeps the dot amber after capture ends,
  // which is the whole point of showing it.
  return view.phase === "finalizing" || view.phase === "starting" ? "processing" : "off";
}

/**
 * One panel host's shown state, readable outside React. A plain store keeps one
 * authority shared by the header toggle, the shortcut and the column seat, and
 * keeps it alive across every render of the panel and the column.
 */
export interface PanelVisibility {
  /** Open or close the panel. */
  set(shown: boolean): void;
  /** Flip the panel between open and closed. */
  toggle(): void;
  /**
   * Publish the panel's latest snapshot. A recording start opens the panel; an
   * end, a failure or a pause leaves the panel exactly as the user left it.
   * @param view - the panel's latest snapshot, or null before the first read.
   */
  observe(view: PanelSnapshot): void;
  getSnapshot(): boolean;
  /** What the conversation-header dot should say right now. */
  status(): PanelIndicator;
  subscribe(listener: () => void): () => void;
}

/**
 * Create the shown state one panel host owns.
 * @param open - how this seat makes the panel visible. The tab seat passes the
 * dock's `openTab`, because a tab is shown by the dock, not by a plugin flag;
 * without it a toggle would flip a boolean nothing on screen reads.
 */
export function createPanelVisibility(open?: (() => void) | undefined): PanelVisibility {
  let shown = false;
  let recording = false;
  let status: PanelIndicator = "off";
  const listeners = new Set<() => void>();
  const publishStatus = (view: PanelSnapshot) => {
    const next = panelIndicator(view);
    if (next === status) return;
    status = next;
    for (const listener of listeners) listener();
  };
  const publish = (next: boolean) => {
    if (shown === next) return;
    shown = next;
    for (const listener of listeners) listener();
  };
  const reveal = () => {
    if (open !== undefined) {
      open();
      return;
    }
    publish(true);
  };
  return {
    set: publish,
    // Opening is delegated to the seat, so the toggle and the shortcut can never
    // set a flag the dock does not honour.
    toggle: () => (shown ? publish(false) : reveal()),
    observe: (view) => {
      const active = phaseIsActive(view);
      const opened = active && !recording;
      recording = active;
      // Only a start opens the panel; nothing about a recording closes it.
      if (opened) reveal();
      publishStatus(view);
    },
    getSnapshot: () => shown,
    status: () => status,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/**
 * Subscribe to the panel's shown state.
 * @param visibility - the host's shown state.
 * @returns whether the panel is open.
 */
export function usePanelVisibility(visibility: PanelVisibility): boolean {
  return useSyncExternalStore(visibility.subscribe, visibility.getSnapshot, visibility.getSnapshot);
}

/** The shortcut chord: a physical key plus its modifiers. */
export interface ShortcutChord {
  readonly code: string;
  readonly modifiers: readonly string[];
}

/**
 * The chords the toggle binds by default. `primary+alt+R` does not collide with
 * DSH's `mod+B` sidebar toggle, and the alt clears the browser's reload keys.
 */
export const TOGGLE_SHORTCUT_DEFAULTS: Readonly<Record<string, ShortcutChord>> = {
  "desktop:macos": { code: "KeyR", modifiers: ["primary", "alt"] },
  "desktop:windows": { code: "KeyR", modifiers: ["primary", "alt"] },
  "desktop:linux": { code: "KeyR", modifiers: ["primary", "alt"] },
  // On the web `primary+alt+R` refreshes the page, so the web profiles add shift.
  "web:macos": { code: "KeyR", modifiers: ["primary", "alt", "shift"] },
  "web:windows": { code: "KeyR", modifiers: ["primary", "alt", "shift"] },
};

/** The command id the toggle registers under. */
export const TOGGLE_SHORTCUT_ID = "dsh-asr.recording.toggle";

/** One shortcut definition, in the shape the host's shortcuts face accepts. */
export interface ToggleShortcutDefinition {
  readonly id: string;
  readonly label: () => string;
  readonly aliases: readonly string[];
  readonly defaults: Readonly<Record<string, ShortcutChord>>;
  readonly regions: readonly string[];
  readonly resolve: (context: { readonly modal: string | null }) =>
    | { readonly status: "handled"; readonly run: () => void }
    | { readonly status: "pass" };
}

/** The host's shortcuts face, narrowed to the one registration this plugin makes. */
export interface ShortcutRegistration {
  register(definition: ToggleShortcutDefinition): () => void;
}

/**
 * Build the toggle's command. The chord performs the same transition as the
 * header button, and it stays out of modal surfaces.
 * @param toggle - the transition the chord performs.
 * @param label - the command's visible label.
 */
export function toggleShortcut(toggle: () => void, label: () => string): ToggleShortcutDefinition {
  return {
    id: TOGGLE_SHORTCUT_ID,
    label,
    aliases: ["recording", "toggle recording panel"],
    defaults: TOGGLE_SHORTCUT_DEFAULTS,
    regions: ["page"],
    resolve: ({ modal }) => modal === null ? { status: "handled", run: toggle } : { status: "pass" },
  };
}

/**
 * Register the toggle command with the host's shortcuts face and return its
 * disposer. Split from the hook so the registration contract can be exercised
 * without depending on React internals.
 */
export function registerToggleShortcut(shortcuts: ShortcutRegistration | undefined, toggle: () => void,
  label: () => string): (() => void) | undefined {
  return shortcuts?.register(toggleShortcut(toggle, label));
}

/**
 * Register the toggle with the host's shortcuts face for the life of the
 * caller's fiber.
 * @param shortcuts - the host's `ctx.shortcuts`, when the profile provides it.
 * @param toggle - the transition the chord performs.
 * @param label - the command's visible label.
 */
export function useToggleShortcut(shortcuts: ShortcutRegistration | undefined, toggle: () => void,
  label: () => string): void {
  useEffect(() => registerToggleShortcut(shortcuts, toggle, label), [label, shortcuts, toggle]);
}

/**
 * Report the panel's composition while the seat is mounted, and withdraw the
 * column when the seat goes away so the frame keeps no track for a panel that
 * no longer exists.
 * @param layout - the layout service face.
 * @param shown - whether the panel is open.
 * @param frame - the frame's current geometry report.
 */
export function useReportedPresentation(layout: PresentationLayout, shown: boolean, frame: RecordingPanelFrame): void {
  const presentation = presentationFor(frame.viewportWidth, frame.canShow);
  const { fullscreen, track } = presentation;
  // Re-report on every render: the frame reads the column composition from the
  // latest report, and a repeated request is how a collapse is withdrawn.
  useEffect(() => {
    reportPresentation(layout, shown, { fullscreen, track });
  });
  useEffect(() => () => layout.closeRightbar(), [layout]);
}

/** The panel the seat renders; the host hands it the snapshot sink. */
export type PanelBody = (onSnapshot: (view: PanelSnapshot) => void) => ReactNode;

/** The root occupant of DSH's right column. */
export interface RecordingPanelSeatProps {
  readonly visibility: PanelVisibility;
  readonly frame: RecordingPanelFrame;
  readonly layout: PresentationLayout;
  readonly panel: PanelBody;
}

/**
 * Build the root occupant of DSH's `rightbar` slot. It always renders the panel,
 * so a collapsed column hides the panel instead of destroying it.
 * @param props - the host state, the frame report and the panel to render.
 */
export function RecordingPanelSeat(props: RecordingPanelSeatProps) {
  const shown = usePanelVisibility(props.visibility);
  useReportedPresentation(props.layout, shown, props.frame);
  const observe = useCallback((view: PanelSnapshot) => props.visibility.observe(view), [props.visibility]);
  const { fullscreen } = presentationFor(props.frame.viewportWidth, props.frame.canShow);
  return <div className={styles.seat} hidden={!shown} data-recording-panel={shown ? "open" : "closed"}
    data-recording-panel-presentation={fullscreen ? "fullscreen" : "track"}>
    {props.panel(observe)}
  </div>;
}

/** The icon-only way in and out of the panel. */
export function RecordingPanelToggle(props: {
  readonly visibility: PanelVisibility;
  readonly translate: (key: MeetingReferenceLocaleKey) => string;
}) {
  const shown = usePanelVisibility(props.visibility);
  const label = props.translate(shown ? "panel.collapse" : "panel.expand");
  return <Tooltip label={label}>
    <Button variant="ghost" size="sm" aria-label={label} aria-pressed={shown}
      data-recording-toggle={shown ? "open" : "closed"} onClick={() => props.visibility.toggle()}>
      <svg aria-hidden="true" className={styles.toggleIcon} viewBox="0 0 20 20" fill="none">
        <path d={panelToggleIconPath} fill="currentColor" fillRule="evenodd" clipRule="evenodd" />
      </svg>
    </Button>
  </Tooltip>;
}

/** Copy for the header dot, keyed by what it is saying. */
const INDICATOR_COPY: Readonly<Record<Exclude<PanelIndicator, "off">, "panel.indicatorRecording"
| "panel.indicatorPaused" | "panel.indicatorProcessing">> = {
  recording: "panel.indicatorRecording",
  paused: "panel.indicatorPaused",
  processing: "panel.indicatorProcessing",
};

/**
 * The status dot beside the panel toggle in the conversation header.
 *
 * Green while audio is being captured, amber while the meeting is being
 * transcribed or ingested, and nothing at all when the plugin is idle, so a
 * quiet header stays quiet.
 * @param props - the shared shown state and the plugin's copy binding.
 */
export function RecordingStatusDot(props: {
  readonly visibility: PanelVisibility;
  readonly translate: (key: MeetingReferenceLocaleKey) => string;
}) {
  const status = useSyncExternalStore(props.visibility.subscribe,
    () => props.visibility.status(), () => props.visibility.status());
  if (status === "off") return null;
  const label = props.translate(INDICATOR_COPY[status]);
  return <span className={styles.statusDot} data-status={status} role="status" aria-label={label}
    title={label} data-recording-status={status} />;
}

/** What the sidebar injects into a tab body: the framework's tab hook. */
export interface TabHookInjected {
  readonly useTabInfo: () => {
    readonly sidebar: { readonly expanded: boolean; readonly fullscreen: boolean };
    readonly panel: { readonly isFloating: boolean };
    readonly tab: { readonly visible: boolean; readonly id: string; readonly kind?: string };
  };
}

/** The body a tab type renders inside the sidebar's pane. */
export interface RecordingPanelTabProps extends TabHookInjected {
  readonly visibility: PanelVisibility;
  readonly panel: PanelBody;
}

/**
 * The panel as a right-sidebar tab body.
 *
 * The tab's own record decides what is shown, so the plugin tracks no geometry:
 * the dock owns the track, the resize handle and the narrow/fullscreen rule. The
 * tab outlives a collapse (`tab.signal` aborts only when the record disappears),
 * and a recording never closes it — only the user or the dock does.
 * @param props - the injected tab hook, the shared shown state and the panel.
 */
export function RecordingPanelTab({ panel, useTabInfo, visibility }: RecordingPanelTabProps) {
  const info = useTabInfo();
  const observe = useCallback((view: PanelSnapshot) => visibility.observe(view), [visibility]);
  return <div className={styles.seat} data-recording-panel="tab"
    data-recording-panel-visible={info.tab.visible ? "true" : "false"}
    data-recording-panel-presentation={info.sidebar.fullscreen ? "fullscreen" : "track"}
    hidden={!info.tab.visible}>
    {panel(observe)}
  </div>;
}

/** The recording panel's public props; `onSnapshot` is the host's own addition. */
export type PanelProps = Omit<Parameters<typeof RecordingAssistant>[0], "onSnapshot">;

/** The panel seat options the plugin body passes down. */
export interface SeatRecordingPanelOptions {
  readonly visibility: PanelVisibility;
  readonly layout: PresentationLayout;
  readonly translate: (key: MeetingReferenceLocaleKey) => string;
  /** The panel's own props, unchanged: the host only adds the snapshot sink. */
  readonly panelProps: PanelProps;
}

/**
 * Build the panel body for the column: the recording panel with the host's
 * snapshot sink added, so a start opens the panel while every visible item
 * stays the panel's own.
 * @param options - the host state and the panel's props.
 */
export function recordingPanelBody(options: Pick<SeatRecordingPanelOptions, "panelProps">): PanelBody {
  return onSnapshot => <RecordingAssistant {...options.panelProps} onSnapshot={onSnapshot} />;
}
