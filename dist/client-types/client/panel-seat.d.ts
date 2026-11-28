import type { Context as ClientContext } from "@deepseek-ai/cordis";
import type { ConnectionHandle } from "@deepseek-ai/dsh-client-connection/client";
import type { ConfigForm } from "@deepseek-ai/dsh-client-ui-settings/client";
import type { MeetingReferenceCoordinator } from "./meeting-reference-coordinator.js";
import type { Translate } from "./RecordingPanel.js";
import { type ShortcutRegistration } from "./panel-host.js";
/** The fallback column slot, used only when the tab surface is unavailable. */
export declare const PANEL_SLOT = "rightbar";
/**
 * The conversation header's actions list, where a session toolbar belongs.
 *
 * Not `conversation.session.header.corner`: DSH declares that slot `kind:
 * "single"` and already seats its own column expand control at priority 0, so a
 * second registration at the same priority throws and aborts our apply. A list
 * slot takes several entries and orders them by priority.
 */
export declare const TOGGLE_SLOT = "conversation.session.header.actions";
export declare const TOGGLE_SLOT_ID = "dsh-asr-recording-toggle";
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
export declare function seatRecordingPanel(ctx: ClientContext, options: SeatedPanelOptions): SeatKind;
