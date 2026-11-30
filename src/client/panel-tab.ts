import type { Context as ClientContext } from "@deepseek-ai/cordis";

/*
 * The recording panel as a tab type of DSH's right sidebar.
 *
 * The sidebar is a tabbed dock that already owns the right column in every
 * profile: it places the panel, draws its resize handle and covers the frame
 * when the column is too narrow. Registering here instead of claiming the
 * `rightbar` slot means the plugin owns no geometry, and DSH's own narrow and
 * fullscreen rules apply unchanged.
 *
 * The types below mirror the sidebar's published declarations. They are local
 * so this module needs no import from that package: the faces arrive from cordis
 * at runtime, and the structural shapes are all this plugin actually uses.
 */

/** The plugin's tab-type identity. A `kind` is shared, an `id` names one implementation. */
export const RECORDING_TAB_ID = "@huliux/dsh-asr-plugin/recording";
/** The page kind this plugin opens and owns. */
export const RECORDING_TAB_KIND = "dsh-asr.recording";

/** One box on the sidebar's guide page that opens this type. */
export interface GuideEntry {
  readonly id: string;
  readonly order: number;
  readonly title: () => string;
  readonly description?: () => string;
}

/** A page type's registry definition. */
export interface TabDefinition {
  readonly id: string;
  readonly kind: string;
  /** `extension` is the band for a type from outside the product. */
  readonly priority: "extension" | "builtin" | "fallback";
  /** The tab chip's text, captured into the layout record when the tab opens. */
  readonly title: (address: string) => string;
  /** Where the type appears besides an explicit open; omit to stay off the guide. */
  readonly guide?: readonly GuideEntry[];
}

/** The tab registry face this plugin registers into. */
export interface TabRegistry {
  register(definition: TabDefinition): () => void;
}

/** The navigation face this plugin opens pages through. */
export interface TabController {
  /**
   * Open this kind's type. The dock expands the column in the same step, so the
   * plugin never asks for a track or a fullscreen cover itself.
   * @param kind - the page kind to open.
   */
  openTab(kind: string): void;
}

/** What the sidebar provides under its two service names. */
export interface SidebarFaces {
  readonly tabs: TabRegistry | undefined;
  readonly controller: TabController | undefined;
}

/** Both faces present, which is what the tab seat needs. */
export interface AvailableSidebarFaces extends SidebarFaces {
  readonly tabs: TabRegistry;
  readonly controller: TabController;
}

/**
 * Read the sidebar's faces without requiring them. The sidebar ships in every
 * profile, but a host that withholds it must leave this plugin working through
 * its fallback rather than failing to apply, so the lookup is non-strict.
 * @param ctx - client root context.
 * @returns whichever faces the profile provides.
 */
/**
 * Read one optional service.
 *
 * Cordis resolves a service per calling fiber and throws from the property
 * getter when the fiber did not inject it, so a plugin that wants a service it
 * cannot require must read it through `get(name, true)` inside a guard. Reading
 * `ctx.shortcuts` as a property would abort `apply` and take the whole plugin
 * down with it.
 * @param ctx - client root context.
 * @param name - service key.
 * @returns the service, or undefined when this host does not provide it.
 */
export function readOptionalService<T>(ctx: ClientContext, name: string): T | undefined {
  try {
    return (ctx as { get(name: string, strict?: boolean): unknown }).get(name, true) as T | undefined;
  } catch {
    return undefined;
  }
}

export function readSidebarFaces(ctx: ClientContext): SidebarFaces {
  const read = (name: string): unknown => {
    try {
      return (ctx as { get(name: string, strict?: boolean): unknown }).get(name, true);
    } catch {
      return undefined;
    }
  };
  return {
    tabs: read("sidebarRightTabs") as TabRegistry | undefined,
    controller: read("sidebarRight") as TabController | undefined,
  };
}

/**
 * Whether the profile offers the tab surface this plugin seats into.
 * @param faces - the faces read from the context.
 * @returns whether to use the tab seat rather than the column fallback.
 */
export function hasTabSurface(faces: SidebarFaces): faces is AvailableSidebarFaces {
  return faces.tabs !== undefined && faces.controller !== undefined;
}

/** The definition this plugin registers, before its copy is attached. */
export const RECORDING_TAB_BASE: Omit<TabDefinition, "title" | "guide"> = {
  id: RECORDING_TAB_ID,
  kind: RECORDING_TAB_KIND,
  priority: "extension",
};

/** The copy the tab seat renders with. */
export interface TabCopy {
  /** The tab chip text, read fresh so a language switch lands. */
  readonly title: () => string;
  readonly guideTitle: () => string;
  readonly guideDescription: () => string;
}

/**
 * The definition to register, with this plugin's copy and its guide box.
 * @param copy - the tab and guide text.
 * @returns the definition.
 */
export function recordingTabDefinition(copy: TabCopy): TabDefinition {
  return {
    ...RECORDING_TAB_BASE,
    title: () => copy.title(),
    guide: [{ id: RECORDING_TAB_KIND, order: 100, title: () => copy.guideTitle(),
      description: () => copy.guideDescription() }],
  };
}

/** The minimal slot face this module registers bodies into. */
export interface SlotFace {
  inject(name: string, register: () => unknown): unknown;
  register(options: Record<string, unknown>, component: unknown): unknown;
}

/**
 * Register the two seat stages: the type, then its body and title.
 * @param ctx - client root context; needs `slots`.
 * @param faces - the sidebar faces, already known to be present.
 * @param copy - the tab and guide text.
 * @param body - the tab body component, which receives `useTabInfo` injected.
 * @returns a disposer for all three registrations, in reverse order.
 */
export function registerRecordingTab(
  ctx: ClientContext, faces: AvailableSidebarFaces, copy: TabCopy, body: unknown,
): () => void {
  const definition = recordingTabDefinition(copy);
  const slots = (ctx as unknown as { slots: SlotFace }).slots;
  const disposeType = faces.tabs.register(definition);
  const inject = (name: string, component: unknown): unknown =>
    slots.inject(name, () => slots.register({ name, key: definition.id }, component));
  const disposeBody = inject("sidebar.right.pane.tab", body);
  const disposeTitle = inject("sidebar.right.pane.tab.title", () => copy.title());
  return () => {
    for (const handle of [disposeTitle, disposeBody, disposeType]) {
      if (typeof handle === "function") (handle as () => void)();
      else if (handle !== undefined && typeof (handle as { dispose?: unknown }).dispose === "function") {
        (handle as { dispose(): void }).dispose();
      }
    }
  };
}
