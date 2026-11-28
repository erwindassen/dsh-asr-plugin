import { useState } from "react";

/**
 * The recording panel is hosted in DSH's right column, so the frame owns its
 * width, placement, resize handle and fullscreen cover. The panel keeps only the
 * collapse of its own body, and that collapse never unmounts anything: the body
 * is hidden, so its drafts, attribution edits and scroll position all survive.
 */
export interface HostedPanelLayout {
  /** Whether the body is shown. A collapsed panel keeps its state. */
  readonly expanded: boolean;
  /** The column decides the size; the panel contributes no geometry. */
  readonly style: undefined;
  /** Collapse and expand, for the header control and keyboard use. */
  readonly toggle: () => void;
  /** Back to the default view: body shown. */
  readonly reset: () => void;
}

/**
 * The panel's local collapse within a column it does not size.
 * @returns the layout the view renders.
 */
export function useHostedPanelLayout(): HostedPanelLayout {
  const [expanded, setExpanded] = useState(true);
  return {
    expanded,
    style: undefined,
    toggle: () => setExpanded(previous => !previous),
    reset: () => setExpanded(true),
  };
}
