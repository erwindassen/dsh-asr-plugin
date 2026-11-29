import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { MODEL_SETTINGS_NAMESPACE, modelEn, modelZh } from "../../src/client/model-settings-locales.js";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));

/** Every stylesheet the appearance setting is supposed to reach. */
const STYLESHEETS = ["src/client/RecordingPanel.module.css", "src/client/ModelSettingsPage.module.css"];

describe("the appearance section", () => {
  it("is offered in both languages under the plugin's own namespace", () => {
    expect(MODEL_SETTINGS_NAMESPACE).toBe("dsh-asr.models");
    for (const dictionary of [modelZh, modelEn]) {
      const keys = dictionary as Record<string, string>;
      for (const key of ["appearance", "fontFamily", "fontSize", "appearancePreview"]) {
        expect(keys[key]).toBeTypeOf("string");
        expect(keys[key]?.trim()).not.toBe("");
      }
      expect(Object.keys(keys).filter(key => key.startsWith("appearance"))).not.toHaveLength(0);
    }
    // The two dictionaries must describe the same screen, key for key.
    expect(Object.keys(modelZh).sort()).toEqual(Object.keys(modelEn).sort());
  });

  it("keeps its labels out of the plugin's locale/ bundles", () => {
    // locale/*.json carries the host-facing meta and OKF strings; the settings
    // page reads model-settings-locales.ts instead, and a key added in the wrong
    // place is invisible at runtime.
    const bundle = JSON.parse(readFileSync(`${ROOT}locale/en.json`, "utf8")) as Record<string, unknown>;
    expect(bundle.appearance).toBeUndefined();
    expect(JSON.stringify(bundle)).not.toContain("appearancePreview");
  });

  it("drives every text size from the shared variables", () => {
    // A hard-coded px size on a text surface would ignore the setting: the
    // panel's root size comes from --dsh-asr-font-size and everything else is
    // em relative to it, so no rule may set its own px font size.
    for (const path of STYLESHEETS) {
      const css = readFileSync(`${ROOT}${path}`, "utf8");
      const fixed = [...css.matchAll(/font-size:\s*([^;]+);/gu)]
        .map(match => match[1]?.trim() ?? "")
        .filter(value => value.endsWith("px") && !value.startsWith("var("));
      expect(fixed, `${path} hard-codes a text size`).toEqual([]);
    }
    const panel = readFileSync(`${ROOT}src/client/RecordingPanel.module.css`, "utf8");
    expect(panel).toContain("font-size: var(--dsh-asr-font-size, 12px)");
    expect(panel).toContain("font-family: var(--dsh-asr-font-family");
    const settings = readFileSync(`${ROOT}src/client/ModelSettingsPage.module.css`, "utf8");
    expect(settings).toContain("font-size: var(--dsh-asr-settings-font-size, 13px)");
  });
});
