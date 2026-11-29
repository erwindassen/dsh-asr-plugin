import { useId, useRef, useState } from "react";
import { Button, Input, Switch } from "@deepseek-ai/dsh-client-ui-primitives";
import type { ConfigPageForm } from "@deepseek-ai/dsh-client-ui-plugin-manager/client";
import type { ClientConnectionRpc } from "@deepseek-ai/dsh-client-connection/client";
/** One field write on the settings Remote; the shape the shared form sends. */
type SettingsOp = { readonly op: "set"; readonly path: readonly string[]; readonly value: unknown };
import { callRecordingRpc } from "./recording-rpc-transport.js";
import {
  UI_FONT_CHOICES, UI_FONT_SIZE_MAX, UI_FONT_SIZE_MIN,
  cssFontFamily, isSafeFontFamily, panelFontSizePx, readUiAppearance, settingsFontSizePx,
  uiAppearanceStyle,
  type UiAppearance,
} from "./appearance.js";
import type { ModelSettingsTranslate } from "./model-settings-locales.js";
import styles from "./ModelSettingsPage.module.css";

interface Props {
  readonly form: ConfigPageForm | undefined;
  readonly rpc: ClientConnectionRpc;
  readonly t: ModelSettingsTranslate;
  /** Host-supplied binding; omitted, the section reads the plugin Config keys. */
  readonly okf?: OkfSettingsBinding;
  /**
   * The settings Remote, for a refusal the shared form swallows. Its `mutate`
   * returns `false` and discards the Host's reason, so a write that is refused
   * looks identical to a write that did nothing.
   */
  readonly remote?: SettingsMutator | undefined;
}

/** The one call this page makes on the settings Remote, and what a refusal says. */
export interface SettingsMutator {
  mutate(namespace: string, ops: readonly SettingsOp[], revision: number):
    Promise<{ readonly ok: true } | { readonly ok: false; readonly error: { readonly message: string } }>;
}

export interface OkfSettingsValues {
  readonly directory: string;
  readonly autoIngest: boolean;
}

/**
 * Persistence surface for the Open knowledge base section. A host that keeps
 * these settings outside the `dsh-asr` Config schema passes its own binding
 * instead of relying on the default `okf_directory` / `okf_ingest` keys.
 */
export interface OkfSettingsBinding {
  readonly directory: string;
  readonly autoIngest: boolean;
  readonly writable: boolean;
  chooseDirectory(): Promise<string | null>;
  save(next: OkfSettingsValues): Promise<boolean>;
}

function okfAccepted(value: unknown): OkfSettingsValues {
  if (typeof value !== "object" || value === null) return { directory: "", autoIngest: true };
  const fields = value as Record<string, unknown>;
  const directory = fields.okf_directory;
  const autoIngest = fields.okf_ingest;
  return {
    directory: typeof directory === "string" ? directory : "",
    autoIngest: typeof autoIngest === "boolean" ? autoIngest : true,
  };
}

function OkfSettingsSection({ binding, t }: { readonly binding: OkfSettingsBinding; readonly t: ModelSettingsTranslate }) {
  const accepted: OkfSettingsValues = { directory: binding.directory, autoIngest: binding.autoIngest };
  const [draft, setDraft] = useState<OkfSettingsValues | null>(null);
  const [picking, setPicking] = useState(false);
  const [failure, setFailure] = useState<"invalid" | "save" | null>(null);
  const value = draft ?? accepted;
  const writable = binding.writable;
  const unchanged = value.directory.trim() === accepted.directory.trim() && value.autoIngest === accepted.autoIngest;

  const choose = async (): Promise<void> => {
    setPicking(true);
    setFailure(null);
    try {
      const chosen = await binding.chooseDirectory();
      if (chosen !== null) setDraft({ directory: chosen, autoIngest: value.autoIngest });
    } catch {
      setFailure("save");
    } finally {
      setPicking(false);
    }
  };

  const save = async (): Promise<void> => {
    const next = value.directory.trim();
    if (next !== "" && !next.startsWith("/")) {
      setFailure("invalid");
      return;
    }
    setFailure(null);
    try {
      const saved = await binding.save({ directory: next, autoIngest: value.autoIngest });
      if (saved) setDraft(null);
      else setFailure("save");
    } catch {
      setFailure("save");
    }
  };

  return <section className={styles.card} aria-label={t("okf")}>
    <div className={styles.heading}>
      <div>
        <h4 className={styles.title}>{t("okf")}</h4>
        <p className={styles.description}>{t("okfConsent")}</p>
      </div>
    </div>
    <div className={styles.downloadRouting}>
      <label><span className={styles.label}>{t("okfFolder")}</span>
        <Input value={value.directory} placeholder={t("transcriptFolderUnset")} autoComplete="off" spellCheck={false}
          disabled={!writable || picking}
          onChange={event => setDraft({ directory: event.target.value, autoIngest: value.autoIngest })} />
      </label>
      <div className={styles.runtimeRow}>
        <span className={styles.label}>{t("okfAutoIngest")}</span>
        <Switch checked={value.autoIngest} label={t("okfAutoIngest")} disabled={!writable || picking}
          onChange={next => setDraft({ directory: value.directory, autoIngest: next })} />
      </div>
    </div>
    <div className={styles.downloadActions}>
      <Button size="sm" variant="outline" disabled={!writable || picking} onClick={() => { void choose(); }}>
        {t("chooseFolder")}
      </Button>
      <Button size="sm" disabled={!writable || picking || unchanged}
        onClick={() => { void save(); }}>{t("save")}</Button>
    </div>
    {failure === null ? null : <p className={styles.error} role="status">
      {t(failure === "invalid" ? "transcriptFolderInvalid" : "okfSaveFailed")}
    </p>}
  </section>;
}

/**
 * Default folder for exported transcripts and the Open knowledge base section.
 * The macOS chooser runs on the host, so the same dialog is available from the
 * recording panel when no folder is configured yet.
 */

/** The Config namespace this page edits, which is also the plugin entry id. */
const APPEARANCE_NAMESPACE = "dsh-asr";

/** The step the size slider moves by, as a fraction of the base size. */
const SIZE_STEP = 0.05;

/**
 * Persistence surface for the appearance section. A host that keeps these
 * settings elsewhere passes its own binding, like the Open knowledge base one.
 */
export interface AppearanceSettingsBinding {
  readonly value: UiAppearance;
  readonly writable: boolean;
  /** @returns whether the Host accepted the write. */
  save(next: UiAppearance): Promise<boolean>;
  /**
   * The Host's own words for the last refusal, when the Remote could report
   * one. Shown verbatim: a paraphrase of a validation error is worse than none.
   */
  refusal?(): string | null;
}

function appearanceFailure(family: string): "unsafe" | "save" | null {
  if (family.trim() !== "" && !isSafeFontFamily(family)) return "unsafe";
  return null;
}

/**
 * Font family and text size for the plugin's own surfaces.
 *
 * Both are written as CSS custom properties on a live preview, so the change is
 * visible before it is saved; an untouched pair keeps DSH's typography.
 * @param props - the binding and the settings dictionary.
 */
function AppearanceSettingsSection({ binding, t }: {
  readonly binding: AppearanceSettingsBinding;
  readonly t: ModelSettingsTranslate;
}) {
  const [draft, setDraft] = useState<UiAppearance | null>(null);
  const [failure, setFailure] = useState<"unsafe" | "save" | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const familyId = useId();
  const sizeId = useId();
  const accepted = binding.value;
  const value = draft ?? accepted;
  const writable = binding.writable;
  const unchanged = value.family.trim() === accepted.family.trim() && value.scale === accepted.scale;

  const persist = async (): Promise<void> => {
    const problem = appearanceFailure(value.family);
    if (problem !== null) { setFailure(problem); return; }
    setSaving(true);
    setFailure(null);
    setRefusal(null);
    try {
      const saved = await binding.save({ family: value.family.trim(), scale: value.scale });
      if (saved) setDraft(null);
      else {
        setFailure("save");
        setRefusal(binding.refusal?.() ?? null);
      }
    } finally {
      setSaving(false);
    }
  };

  return <section className={styles.card} aria-label={t("appearance")}
    style={uiAppearanceStyle(value)}>
    <span className={styles.label}>{t("appearance")}</span>
    <p className={styles.description}>{t("appearanceIntro")}</p>
    <label htmlFor={familyId}><span className={styles.label}>{t("fontFamily")}</span></label>
    <Input id={familyId} value={value.family} disabled={!writable} placeholder={t("fontFamilyDefault")}
      onChange={(event: { target: { value: string } }) => {
        setFailure(null);
        setDraft({ family: event.target.value, scale: value.scale });
      }} />
    <div className={styles.row}>
      {UI_FONT_CHOICES.map(choice => <Button key={choice.value} size="sm" variant="ghost"
        disabled={!writable} onClick={() => { setFailure(null); setDraft({ family: choice.value, scale: value.scale }); }}>
        {t(choice.label === "system" ? "fontSystem" : choice.label === "Sans" ? "fontSans"
          : choice.label === "Serif" ? "fontSerif" : "fontMono")}
      </Button>)}
    </div>
    <label htmlFor={sizeId}><span className={styles.label}>{t("fontSize")}</span></label>
    <input id={sizeId} type="range" min={UI_FONT_SIZE_MIN} max={UI_FONT_SIZE_MAX} step={SIZE_STEP}
      value={value.scale} disabled={!writable} aria-valuetext={`${settingsFontSizePx(value.scale)} px`}
      onChange={(event: { target: { value: string } }) => {
        setDraft({ family: value.family, scale: Number(event.target.value) });
      }} />
    <p className={styles.description} aria-live="polite">
      {t("fontSizeValue")
        .replace("{px}", String(settingsFontSizePx(value.scale)))
        .replace("{panelPx}", String(panelFontSizePx(value.scale)))}
    </p>
    {/* The preview carries the family inline and takes its size from the
        section's own variable: a hard-coded `fontSize` here would lose to the
        stylesheet's `1em` and never show the chosen text size. */}
    <p className={styles.description} data-appearance-preview=""
      style={{ fontFamily: cssFontFamily(value.family) === "" ? undefined : cssFontFamily(value.family) }}>
      {t("appearancePreview")}
    </p>
    {failure === "unsafe" ? <p className={styles.error} role="alert">{t("fontFamilyUnsafe")}</p> : null}
    {failure === "save" ? <p className={styles.error} role="alert" data-appearance-refusal={refusal === null ? "" : refusal}>
      {refusal === null ? t("appearanceSaveFailed") : `${t("appearanceSaveFailed")} (${refusal})`}
    </p> : null}
    <div className={styles.row}>
      <Button size="sm" disabled={!writable || saving || unchanged} onClick={() => void persist()}>
        {saving ? t("appearanceSaving") : t("save")}
      </Button>
      <Button size="sm" variant="ghost" disabled={draft === null}
        onClick={() => { setDraft(null); setFailure(null); }}>{t("reset")}</Button>
    </div>
  </section>;
}

/**
 * The plugin's settings page.
 *
 * Transcripts live in the database and a one-off save asks for its own file, so
 * there is no transcript folder to configure: the Open knowledge base section is
 * the whole page.
 */
export function TranscriptSettings({ form, rpc, t, okf, remote }: Props) {
  const writable = form?.state.writable === true && form.state.status === "ready";

  const chooseOkf = async (): Promise<string | null> => {
    const result = await callRecordingRpc(rpc, "okf/choose-directory", {});
    if (result.ok && typeof result.value === "string") return result.value;
    if (!result.ok && result.error.message === "CANCELLED_BY_USER") return null;
    throw new Error("OKF_DIRECTORY_PICK_FAILED");
  };

  const saveOkf = async (next: OkfSettingsValues): Promise<boolean> => {
    const target = form;
    const fence = target?.state.revision;
    if (target === undefined || fence === undefined) return false;
    try {
      return await target.mutate([
        { op: "set", path: ["okf_directory"], value: next.directory },
        { op: "set", path: ["okf_ingest"], value: next.autoIngest },
      ], fence);
    } catch {
      return false;
    }
  };

  const binding: OkfSettingsBinding = okf ?? {
    ...okfAccepted(form?.state.value),
    writable,
    chooseDirectory: chooseOkf,
    save: saveOkf,
  };
  // A refused write is the one failure the shared form cannot explain: it
  // returns `false` and throws the Host's reason away. Replaying the same two
  // fields through the Remote keeps that reason, so the section can print it.
  const lastRefusal = useRef<string | null>(null);
  const saveAppearance = async (next: UiAppearance): Promise<boolean> => {
    lastRefusal.current = null;
    const target = form;
    const fence = target?.state.revision;
    if (target === undefined || fence === undefined) return false;
    const ops = [
      { op: "set" as const, path: ["ui_font_family"], value: next.family },
      { op: "set" as const, path: ["ui_font_scale"], value: next.scale },
    ];
    try {
      const accepted = await target.mutate(ops, fence);
      if (accepted || remote === undefined) return accepted;
      const answer = await remote.mutate(APPEARANCE_NAMESPACE, ops, fence)
        .catch((error: unknown) => ({ ok: false as const, error: { message: String(error) } }));
      lastRefusal.current = answer.ok ? null : answer.error.message;
      return answer.ok;
    } catch (error) {
      lastRefusal.current = String(error);
      return false;
    }
  };

  const appearance: AppearanceSettingsBinding = {
    value: readUiAppearance(form?.state.value),
    writable,
    save: saveAppearance,
    refusal: () => lastRefusal.current,
  };
  return <>
    <OkfSettingsSection binding={binding} t={t} />
    <AppearanceSettingsSection binding={appearance} t={t} />
  </>;
}
