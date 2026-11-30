import type { Context as ClientContext } from "@deepseek-ai/cordis";
import type { ConnectionHandle } from "@deepseek-ai/dsh-client-connection/client";
import type { ConfigForm } from "@deepseek-ai/dsh-client-ui-settings/client";
import { currentSessionId } from "./current-session.js";
import type { MeetingReferenceCoordinator } from "./meeting-reference-coordinator.js";
import type { Translate } from "./RecordingPanel.js";
import {
  RecordingPanelSeat,
  RecordingPanelTab,
  RecordingPanelToggle,
  RecordingStatusDot,
  createPanelVisibility,
  recordingPanelBody,
  toggleShortcut,
  type PresentationLayout,
  type RecordingPanelFrame,
  type ShortcutRegistration,
} from "./panel-host.js";
import {
  RECORDING_TAB_KIND,
  hasTabSurface,
  readSidebarFaces,
  registerRecordingTab,
  type SidebarFaces,
} from "./panel-tab.js";

/** The fallback column slot, used only when the tab surface is unavailable. */
export const PANEL_SLOT = "rightbar";
/**
 * Where the header toggle and its status dot live.
 *
 * `utilities` renders immediately left of `corner`, which holds DSH's own "show
 * session panel" control — so the plugin's control sits beside the one a user
 * reaches for when they want a panel. It is a list slot, never
 * `conversation.session.header.corner`: DSH declares that one `kind: "single"`
 * and seats its own control there at priority 0, so a second registration at
 * the same priority throws and aborts `apply`.
 *
 * The panel stays reachable from the right-sidebar dock and the keyboard
 * command, so nothing depends on this slot existing.
 */
export const TOGGLE_SLOT = "conversation.session.header.utilities";
export const TOGGLE_SLOT_ID = "dsh-asr-recording-toggle";

/** What the panel is rendered with; its public props are unchanged. */
export interface SeatedPanelOptions {
  readonly connection: ConnectionHandle;
  readonly references: MeetingReferenceCoordinator;
  readonly settings?: ConfigForm<Record<string, unknown>> | undefined;
  /** The plugin's one copy binding; the seat only asks for declared keys. */
  readonly translate: Translate;
  /** The shortcut service when the profile provides it; DSH always does. */
  readonly shortcuts?: ShortcutRegistration | undefined;
}

/** Which seat a panel run actually used. */
export type SeatKind = "tab" | "column";

/**
 * Put the recording panel in DSH's right column and give it two ways in: an
 * icon-only conversation-header toggle and one keyboard command.
 *
 * The panel is a tab type of DSH's right sidebar, so the dock owns placement,
 * the resize handle and the narrow/fullscreen rule, and the plugin reports no
 * geometry at all. A host that withholds the sidebar service falls back to the
 * `rightbar` slot, where the plugin does report composition through
 * `ctx.layout` — the only code path that touches layout.
 * @param ctx - client root context.
 * @param options - what the panel renders with, and the shortcut service.
 * @returns which seat was used.
 */
export function seatRecordingPanel(ctx: ClientContext, options: SeatedPanelOptions): SeatKind {
  const translate: Translate = key => options.translate(key);
  const faces = readSidebarFaces(ctx);
  // One authority for "the panel is open", read by the toggle, the shortcut and
  // whichever seat is in force.
  const visibility = createPanelVisibility(hasTabSurface(faces)
    ? () => faces.controller?.openTab(RECORDING_TAB_KIND) : undefined);
  const panel = recordingPanelBody({
    panelProps: {
      currentSessionId: () => currentSessionId(ctx),
      locale: ctx.locale,
      references: options.references,
      rpc: options.connection.rpc,
      ...options.settings === undefined ? {} : { settings: options.settings },
      translate,
    },
  });
  const seatKind: SeatKind = hasTabSurface(faces) ? "tab" : "column";
  if (hasTabSurface(faces)) {
    ctx.effect(() => registerRecordingTab(ctx, faces, {
      title: () => translate("panel.aria"),
      guideTitle: () => translate("panel.aria"),
      guideDescription: () => translate("panel.expand"),
    }, (injected: Parameters<typeof RecordingPanelTab>[0]) => <RecordingPanelTab {...injected}
      panel={panel} visibility={visibility} />), "dsh-asr: recording tab type");
  } else {
    seatFallbackColumn(ctx, faces, panel, visibility);
  }
  ctx.slots.inject(TOGGLE_SLOT, () => ctx.slots.register({
    name: TOGGLE_SLOT,
    id: TOGGLE_SLOT_ID,
  }, () => <>
    <RecordingStatusDot translate={translate} visibility={visibility} />
    <RecordingPanelToggle translate={translate} visibility={visibility} />
  </>));
  const shortcuts = options.shortcuts;
  if (shortcuts !== undefined) {
    ctx.effect(() => shortcuts.register(toggleShortcut(
      () => visibility.toggle(), () => options.translate("panel.toggle"))),
      "dsh-asr: recording panel toggle shortcut");
  }
  return seatKind;
}

/**
 * The documented fallback: claim the `rightbar` slot directly and report
 * composition to the frame. Reached only when the profile provides no
 * `sidebarRight`/`sidebarRightTabs`, which no shipped profile does.
 * @param ctx - client root context.
 * @param faces - the faces that were read, for the diagnostic.
 * @param panel - the panel body.
 * @param visibility - the shared shown state.
 */
function seatFallbackColumn(
  ctx: ClientContext, faces: SidebarFaces, panel: Parameters<typeof RecordingPanelSeat>[0]["panel"],
  visibility: Parameters<typeof RecordingPanelSeat>[0]["visibility"],
): void {
  const layout = (ctx as unknown as { layout: PresentationLayout }).layout;
  console.warn("dsh-asr: right sidebar unavailable, seating the recording panel in the right column",
    { tabs: faces.tabs !== undefined, controller: faces.controller !== undefined, kind: RECORDING_TAB_KIND });
  ctx.slots.inject(PANEL_SLOT, () => ctx.slots.register({
    name: PANEL_SLOT,
  }, (frame: RecordingPanelFrame) => <RecordingPanelSeat frame={frame} layout={layout}
    panel={panel} visibility={visibility} />));
  // The frame keeps no track for a panel that no longer exists.
  ctx.effect(() => () => layout.closeRightbar(), "dsh-asr: recording panel release");
}
