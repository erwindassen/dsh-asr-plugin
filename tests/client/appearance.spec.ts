import { describe, expect, it } from "vitest";

import {
  cssFontFamily, isSafeFontFamily, panelFontSizePx, readUiAppearance, settingsFontSizePx,
  uiAppearanceStyle,
} from "../../src/client/appearance.js";

describe("the appearance of the plugin's own text", () => {
  it("keeps today's typography when nothing is chosen", () => {
    // No declarations at all, so the stylesheet's own defaults apply and an
    // untouched profile renders exactly as it did before these keys existed.
    expect(uiAppearanceStyle({ family: "", scale: 1 })).toEqual({});
    expect(uiAppearanceStyle(readUiAppearance(undefined))).toEqual({});
  });

  it("scales both surfaces from their own base size", () => {
    expect(uiAppearanceStyle({ family: "", scale: 1.25 })).toEqual({
      "--dsh-asr-font-size": "15px",
      // 13 * 1.25 = 16.25, rounded to a whole pixel.
      "--dsh-asr-settings-font-size": "16px",
    });
    expect(settingsFontSizePx(0.85)).toBe(11);
    expect(panelFontSizePx(0.9)).toBe(11);
    // 13 * 1.75 = 22.75; one rounding rule for every surface, so a preview
    // never differs from the rendered size.
    expect(settingsFontSizePx(1.75)).toBe(23);
    expect(panelFontSizePx(0.75)).toBe(9);
    // A scale that lands on a whole pixel passes through untouched.
    expect(panelFontSizePx(1.5)).toBe(18);
    expect(settingsFontSizePx(1)).toBe(13);
  });

  it("carries a chosen family and leaves it out when it is empty", () => {
    expect(uiAppearanceStyle({ family: "Iowan Old Style, Georgia, serif", scale: 1 }))
      .toEqual({ "--dsh-asr-font-family": '"Iowan Old Style", Georgia, serif' });
  });

  it("drops a value that could end the declaration or open a new rule", () => {
    // A backslash, a quote or a brace could close the declaration and start a
    // new rule; every one of them must be refused, and ordinary names pass.
    for (const family of ["x; color: red", "x}", "x{", 'x"', "x'", "x\\", "a < b", "x|y"]) {
      expect(isSafeFontFamily(family)).toBe(false);
      expect(readUiAppearance({ ui_font_family: family, ui_font_scale: 1 }).family).toBe("");
    }
    expect(isSafeFontFamily("Helvetica Neue, Arial, sans-serif")).toBe(true);
    expect(isSafeFontFamily("x".repeat(121))).toBe(false);
  });

  it("refuses a scale outside the admitted range instead of clamping it", () => {
    // A stored value from a hand-edited profile should fall back to the default
    // rather than silently rendering something the user never chose.
    for (const scale of [0.5, 2, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(readUiAppearance({ ui_font_family: "", ui_font_scale: scale }).scale).toBe(1);
    }
    expect(readUiAppearance({ ui_font_scale: 1.35 }).scale).toBe(1.35);
  });

  it("quotes a multi-word family so the browser resolves one family", () => {
    // `Hack Nerd Font` unquoted is two words that match nothing.
    expect(cssFontFamily("Hack Nerd Font")).toBe('"Hack Nerd Font"');
    expect(cssFontFamily("Iowan Old Style, Palatino, Georgia, serif"))
      .toBe('"Iowan Old Style", Palatino, Georgia, serif');
    expect(cssFontFamily("Helvetica Neue, Helvetica, Arial, sans-serif"))
      .toBe('"Helvetica Neue", Helvetica, Arial, sans-serif');
    expect(cssFontFamily("   ")).toBe("");
    expect(uiAppearanceStyle({ family: "Hack Nerd Font", scale: 1 }))
      .toEqual({ "--dsh-asr-font-family": '"Hack Nerd Font"' });
  });

  it("never throws on an unexpected config shape", () => {
    for (const value of [null, 7, "text", [], { ui_font_family: 4, ui_font_scale: "big" }]) {
      expect(readUiAppearance(value)).toEqual({ family: "", scale: 1 });
    }
  });
});
