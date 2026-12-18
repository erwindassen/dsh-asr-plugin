import type { ConfigForm } from "@deepseek-ai/dsh-client-ui-settings/client";
import type { Translate } from "./RecordingPanel.js";
import styles from "./RecordingPanel.module.css";

export type RecognizerEngine = "paraformer" | "parakeet" | "apple";

function normalizeEngine(value: unknown): RecognizerEngine {
  return value === "apple" ? "apple" : value === "parakeet" ? "parakeet" : "paraformer";
}

function engineOf(value: Record<string, unknown> | undefined): RecognizerEngine {
  return normalizeEngine(value?.asr_engine);
}

/**
 * Apple Speech option label. The engine uses the on-device locale chosen in
 * Apple settings, so the option names that locale instead of implying the
 * engine has its own built-in language.
 */
function appleLabel(value: Record<string, unknown> | undefined, translate: Translate): string {
  const locale = typeof value?.apple_speech_locale === "string" ? value.apple_speech_locale : "";
  if (locale === "en_US") return translate("panel.recognizerAppleEnglish");
  if (locale === "zh_CN") return translate("panel.recognizerAppleChinese");
  if (locale !== "") return translate("panel.recognizerAppleLocale", { locale });
  return translate("panel.recognizerAppleUnset");
}

interface RecognizerSelectProps {
  readonly revision?: number | undefined;
  readonly settings: ConfigForm<Record<string, unknown>> | undefined;
  readonly translate: Translate;
}

/**
 * Recognition engine switch for the next recording. Each option names the
 * engine together with its actual coverage or selected locale, since the
 * engines are multilingual models rather than free-standing languages. The
 * choice is the profile `asr_engine` setting, so it stays in step with the
 * plugin settings page, and it is read on every render instead of subscribed so
 * this panel stays a pure view of the recording state.
 */
export function RecognizerSelect(props: RecognizerSelectProps) {
  const { revision, settings, translate } = props;
  const snapshot = settings?.getSnapshot();
  const value = snapshot?.value;
  const engine = engineOf(value);
  const selectable = settings !== undefined && snapshot?.writable === true && snapshot.status === "ready";
  const label = translate("panel.recognizer");
  const change = (value: string): void => {
    const next = normalizeEngine(value);
    const fence = revision ?? snapshot?.revision;
    if (settings === undefined || !selectable || next === engine || fence === undefined) return;
    void settings.mutate([{ op: "set", path: ["asr_engine"], value: next }], fence)
      .catch(() => undefined);
  };
  return <label className={styles.recognizer} title={translate("panel.recognizerHint")}>
    <span className={styles.recognizerLabel}>{label}</span>
    <select className={styles.recognizerSelect} defaultValue={engine} disabled={!selectable}
      aria-label={label} onChange={event => change(event.target.value)}>
      <option value="paraformer">{translate("panel.recognizerParaformer")}</option>
      <option value="parakeet">{translate("panel.recognizerParakeet")}</option>
      <option value="apple">{appleLabel(value, translate)}</option>
    </select>
  </label>;
}
