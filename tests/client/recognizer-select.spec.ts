import { isValidElement, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import type { ConfigForm } from "@deepseek-ai/dsh-client-ui-settings/client";

import { RecognizerSelect } from "../../src/client/RecognizerSelect.js";
import type { Translate } from "../../src/client/RecordingPanel.js";
import { en, zh } from "../../src/client/meeting-reference-locales.js";

type TestLocale = Record<string, string>;

const copy = {
  en: {
    label: "Engine",
    paraformer: "Paraformer · Chinese",
    parakeet: "Parakeet · 25 European languages",
    appleEnglish: "Apple Speech · English (United States)",
    appleChinese: "Apple Speech · Chinese (Simplified, China)",
    appleUnset: "Apple Speech · choose language in settings",
  },
  zh: {
    label: "识别引擎",
    paraformer: "Paraformer · 中文",
    parakeet: "Parakeet · 25 种欧洲语言",
    appleEnglish: "Apple Speech · 英语（美国）",
    appleChinese: "Apple Speech · 中文（简体，中国）",
    appleUnset: "Apple Speech · 请在设置中选择语言",
  },
} as const;

function makeTranslate(locale: TestLocale): Translate {
  return (key, params) => {
    let value = locale[key] ?? key;
    for (const [name, replacement] of Object.entries(params ?? {})) {
      value = value.replaceAll(`{${name}}`, replacement);
    }
    return value;
  };
}

interface ElementProps {
  children?: ReactNode;
  [key: string]: unknown;
}

function flatten(node: ReactNode): Array<{ type: unknown; props: ElementProps }> {
  if (Array.isArray(node)) return node.flatMap(flatten);
  if (!isValidElement(node)) return [];
  const props = node.props as ElementProps;
  return [{ type: node.type, props }, ...flatten(props.children)];
}

function text(node: ReactNode): string {
  if (Array.isArray(node)) return node.map(text).join("");
  if (typeof node === "string" || typeof node === "number") return String(node);
  return isValidElement(node) ? text((node.props as ElementProps).children) : "";
}

function fakeSettings(value: Record<string, unknown>) {
  const mutate = vi.fn(async () => true);
  const snapshot = { value, writable: true, status: "ready", revision: 11 };
  const settings = {
    getSnapshot: () => snapshot,
    mutate,
  } as unknown as ConfigForm<Record<string, unknown>>;
  return { settings, mutate };
}

function renderSelect(locale: TestLocale, value: Record<string, unknown>) {
  const { settings, mutate } = fakeSettings(value);
  const nodes = flatten(RecognizerSelect({ settings, translate: makeTranslate(locale) }));
  const label = nodes.find(node => node.type === "label");
  const labelText = nodes.find(node => node.type === "span");
  const select = nodes.find(node => node.type === "select");
  const options = nodes.filter(node => node.type === "option").map(node => ({
    value: node.props.value as string,
    label: text(node.props.children),
  }));
  if (labelText === undefined || select === undefined) throw new Error("selector markup is missing");
  return { label, labelText: text(labelText.props.children), select, options, mutate };
}

describe("recording panel engine selector", () => {
  it.each([
    { name: "English", locale: en, strings: copy.en },
    { name: "Chinese", locale: zh, strings: copy.zh },
  ])("names the engine and its actual coverage in $name", ({ locale, strings }) => {
    const { label, labelText, select, options } = renderSelect(locale, {
      asr_engine: "apple",
      apple_speech_locale: "en_US",
    });

    expect(labelText).toBe(strings.label);
    expect(label?.props.title).toBe(locale["panel.recognizerHint"]);
    expect(select?.props["aria-label"]).toBe(strings.label);
    expect(options).toEqual([
      { value: "paraformer", label: strings.paraformer },
      { value: "parakeet", label: strings.parakeet },
      { value: "apple", label: strings.appleEnglish },
    ]);
  });

  it.each([
    { name: "English", locale: en, strings: copy.en },
    { name: "Chinese", locale: zh, strings: copy.zh },
  ])("shows the Apple locale selected in settings in $name", ({ locale, strings }) => {
    const appleLabelFor = (value: Record<string, unknown>) =>
      renderSelect(locale, value).options.find(option => option.value === "apple")?.label;

    expect(appleLabelFor({ asr_engine: "apple", apple_speech_locale: "en_US" })).toBe(strings.appleEnglish);
    expect(appleLabelFor({ asr_engine: "apple", apple_speech_locale: "zh_CN" })).toBe(strings.appleChinese);
    expect(appleLabelFor({ asr_engine: "apple", apple_speech_locale: "" })).toBe(strings.appleUnset);
    expect(appleLabelFor({ asr_engine: "apple" })).toBe(strings.appleUnset);
    expect(appleLabelFor({ asr_engine: "apple", apple_speech_locale: "fr_FR" })).toBe("Apple Speech · fr_FR");
  });

  it("keeps writing the selected engine to asr_engine for the next recording", () => {
    const { select, mutate } = renderSelect(en, { asr_engine: "apple", apple_speech_locale: "en_US" });
    const onChange = select?.props.onChange as (event: { target: { value: string } }) => void;

    onChange({ target: { value: "parakeet" } });

    expect(mutate).toHaveBeenCalledWith([{ op: "set", path: ["asr_engine"], value: "parakeet" }], 11);
  });
});
