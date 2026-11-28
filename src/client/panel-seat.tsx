import type { Context as ClientContext } from "@deepseek-ai/cordis";
import type { ConnectionHandle } from "@deepseek-ai/dsh-client-connection/client";
import type { ConfigForm } from "@deepseek-ai/dsh-client-ui-settings/client";
import { currentSessionId } from "./current-session.js";
import type { MeetingReferenceCoordinator } from "./meeting-reference-coordinator.js";
import type { Translate } from "./RecordingPanel.js";
import {
  RecordingPanelSeat,
  RecordingPanelToggle,
  createPanelVisibility,
  recordingPanelBody,
  toggleShortcut,
  type PresentationLayout,
  type RecordingPanelFrame,
  type ShortcutRegistration,
} from "./panel-host.js";

/** DSH's right column: the single slot a column occupant claims. */
export const PANEL_SLOT = "rightbar";
/** The conversation header corner DSH's own column expand control lives in. */
export const TOGGLE_SLOT = "conversation.session.header.corner";
export const PANEL_SLOT_ID = "dsh-asr-recording";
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

/**
 * Seat the recording panel in DSH's right column and give it the two ways in:
 * an icon-only header toggle and one keyboard command. Composition goes to the
 * frame through `ctx.layout` and nothing else.
 * @param ctx - client root context; needs `slots` and `layout`.
 * @param options - what the panel is rendered with, and the shortcut service.
 */
export function seatRecordingPanel(ctx: ClientContext, options: SeatedPanelOptions): void {
  const layout = ctx.layout as PresentationLayout;
  const translate: Translate = key => options.translate(key);
  const visibility = createPanelVisibility();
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
  // Both slots are single-occupant, so the plugin registers one occupant each
  // without an id; the plugin name is the registrant.
  ctx.slots.inject(PANEL_SLOT, () => ctx.slots.register({
    name: PANEL_SLOT,
  }, (frame: RecordingPanelFrame) => <RecordingPanelSeat frame={frame} layout={layout}
    panel={panel} visibility={visibility} />));
  ctx.slots.inject(TOGGLE_SLOT, () => ctx.slots.register({
    name: TOGGLE_SLOT,
  }, () => <RecordingPanelToggle translate={translate} visibility={visibility} />));
  const shortcuts = options.shortcuts;
  if (shortcuts !== undefined) {
    ctx.effect(() => shortcuts.register(toggleShortcut(
      () => visibility.toggle(), () => options.translate("panel.aria"))),
      "dsh-asr: recording panel toggle shortcut");
  }
  // The frame keeps no track for a panel that no longer exists.
  ctx.effect(() => () => layout.closeRightbar(), "dsh-asr: recording panel release");
}
