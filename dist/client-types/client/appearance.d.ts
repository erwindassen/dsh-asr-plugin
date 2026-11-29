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
export declare const UI_FONT_SIZE_MIN = 0.75;
/** Largest accepted text size, in px, at scale 1. */
export declare const UI_FONT_SIZE_MAX = 1.75;
/** The panel's base size when the user has not chosen one. */
export declare const PANEL_FONT_SIZE_PX = 12;
/** The settings page's base size, which is a little larger than the panel's. */
export declare const SETTINGS_FONT_SIZE_PX = 13;
/** Fonts offered by name; anything else can still be typed by hand. */
export declare const UI_FONT_CHOICES: readonly [{
    readonly label: "system";
    readonly value: "";
}, {
    readonly label: "Sans";
    readonly value: "Helvetica Neue, Helvetica, Arial, sans-serif";
}, {
    readonly label: "Serif";
    readonly value: "Iowan Old Style, Palatino, Georgia, serif";
}, {
    readonly label: "Mono";
    readonly value: "SF Mono, Menlo, Monaco, monospace";
}];
/** What the appearance keys hold once parsed. */
export interface UiAppearance {
    readonly family: string;
    readonly scale: number;
}
/** Longest family list accepted, matching the config schema's `max(120)`. */
export declare const UI_FONT_FAMILY_MAX_LENGTH = 120;
/**
 * Whether a font family is safe to put in a CSS declaration.
 * @param value - the candidate family list.
 * @returns whether it can be used as-is.
 */
export declare function isSafeFontFamily(value: string): boolean;
/**
 * Read the appearance keys out of an unknown config value.
 * @param value - the plugin config, as the settings form exposes it.
 * @returns the accepted pair, falling back to the stylesheet defaults.
 */
export declare function readUiAppearance(value: unknown): UiAppearance;
/**
 * Quote a multi-word family the way CSS expects, so `Hack Nerd Font` resolves
 * as one family instead of two words that match nothing. A name that cannot be
 * a CSS identifier without quotes is wrapped in double quotes; the guard above
 * already refused every character that could escape that quoting.
 * @param family - the accepted family list.
 * @returns the value to put in the declaration, or `""` when it is empty.
 */
export declare function cssFontFamily(family: string): string;
/**
 * Build the custom properties the stylesheets read.
 * @param appearance - the accepted pair.
 * @returns declarations for a `style` attribute; empty when nothing is set.
 */
export declare function uiAppearanceStyle(appearance: UiAppearance): Record<string, string>;
/**
 * The text size in px the settings page will use, for the preview line.
 * @param scale - the accepted multiplier.
 * @returns whole pixels, rounded once so every surface snaps the same way.
 */
export declare function settingsFontSizePx(scale: number): number;
/**
 * The text size in px the panel will use, for the preview line.
 * @param scale - the accepted multiplier.
 * @returns whole pixels.
 */
export declare function panelFontSizePx(scale: number): number;
