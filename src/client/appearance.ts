/**
 * The plugin's own typography, as CSS custom properties.
 *
 * The panel and the settings page read two variables each time they paint, so a
 * change lands without a remount: `--dsh-asr-font-family` and
 * `--dsh-asr-font-size` for the panel, `--dsh-asr-settings-font-size` for the
 * settings page, whose root size differs. Empty or out-of-range values are
 * dropped here and the stylesheet's own defaults take over, so a profile that
 * predates these keys renders exactly as before.
 */

/** Smallest accepted text size, in px, at scale 1. */
export const UI_FONT_SIZE_MIN = 0.75;
/** Largest accepted text size, in px, at scale 1. */
export const UI_FONT_SIZE_MAX = 1.75;
/** The panel's base size when the user has not chosen one. */
export const PANEL_FONT_SIZE_PX = 12;
/** The settings page's base size, which is a little larger than the panel's. */
export const SETTINGS_FONT_SIZE_PX = 13;

/** Fonts offered by name; anything else can still be typed by hand. */
export const UI_FONT_CHOICES = [
  { label: "system", value: "" },
  { label: "Sans", value: "Helvetica Neue, Helvetica, Arial, sans-serif" },
  { label: "Serif", value: "Iowan Old Style, Palatino, Georgia, serif" },
  { label: "Mono", value: "SF Mono, Menlo, Monaco, monospace" },
] as const;

/** What the appearance keys hold once parsed. */
export interface UiAppearance {
  readonly family: string;
  readonly scale: number;
}

/**
 * Characters that would end the CSS declaration or open a new rule.
 * Written without a backslash so it survives every bundler and template layer
 * unchanged: the family reaches a `style` attribute, and this is its only guard.
 */
const FORBIDDEN_FAMILY = /[;&{}<>"'|]/u;

/** Longest family list accepted, matching the config schema's `max(120)`. */
export const UI_FONT_FAMILY_MAX_LENGTH = 120;

/**
 * Whether a font family is safe to put in a CSS declaration.
 * @param value - the candidate family list.
 * @returns whether it can be used as-is.
 */
export function isSafeFontFamily(value: string): boolean {
  return value.length <= UI_FONT_FAMILY_MAX_LENGTH
    && !FORBIDDEN_FAMILY.test(value)
    && !value.includes(String.fromCharCode(92));
}

/**
 * Read the appearance keys out of an unknown config value.
 * @param value - the plugin config, as the settings form exposes it.
 * @returns the accepted pair, falling back to the stylesheet defaults.
 */
export function readUiAppearance(value: unknown): UiAppearance {
  if (typeof value !== "object" || value === null) return { family: "", scale: 1 };
  const fields = value as Record<string, unknown>;
  const family = fields.ui_font_family;
  const scale = fields.ui_font_scale;
  return {
    family: typeof family === "string" && isSafeFontFamily(family) ? family : "",
    scale: typeof scale === "number" && Number.isFinite(scale)
      && scale >= UI_FONT_SIZE_MIN && scale <= UI_FONT_SIZE_MAX ? scale : 1,
  };
}

/**
 * Quote a multi-word family the way CSS expects, so `Hack Nerd Font` resolves
 * as one family instead of two words that match nothing. A name that cannot be
 * a CSS identifier without quotes is wrapped in double quotes; the guard above
 * already refused every character that could escape that quoting.
 * @param family - the accepted family list.
 * @returns the value to put in the declaration, or `""` when it is empty.
 */
export function cssFontFamily(family: string): string {
  const value = family.trim();
  if (value === "") return "";
  return value.split(",").map(part => {
    const name = part.trim();
    if (name === "" ) return "";
    // A generic family and a single word need no quotes; anything with a space,
    // a digit first, or punctuation that CSS would split on does.
    const generic = /^(?:serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-[a-z-]+|-apple-system)$/u;
    const bare = /^[a-zA-Z][a-zA-Z0-9-]*$/u.test(name) || generic.test(name);
    return bare ? name : `"${name}"`;
  }).filter(part => part !== "").join(", ");
}

/**
 * Build the custom properties the stylesheets read.
 * @param appearance - the accepted pair.
 * @returns declarations for a `style` attribute; empty when nothing is set.
 */
export function uiAppearanceStyle(appearance: UiAppearance): Record<string, string> {
  const style: Record<string, string> = {};
  const family = cssFontFamily(appearance.family);
  if (family !== "") style["--dsh-asr-font-family"] = family;
  if (appearance.scale !== 1) {
    style["--dsh-asr-font-size"] = `${round(PANEL_FONT_SIZE_PX * appearance.scale)}px`;
    style["--dsh-asr-settings-font-size"] = `${round(SETTINGS_FONT_SIZE_PX * appearance.scale)}px`;
  }
  return style;
}

/**
 * The text size in px the settings page will use, for the preview line.
 * @param scale - the accepted multiplier.
 * @returns whole pixels, rounded once so every surface snaps the same way.
 */
export function settingsFontSizePx(scale: number): number {
  return round(SETTINGS_FONT_SIZE_PX * scale);
}

/**
 * The text size in px the panel will use, for the preview line.
 * @param scale - the accepted multiplier.
 * @returns whole pixels.
 */
export function panelFontSizePx(scale: number): number {
  return round(PANEL_FONT_SIZE_PX * scale);
}

function round(px: number): number {
  return Math.round(px);
}
