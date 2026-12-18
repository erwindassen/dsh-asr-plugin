import { useEffect, useState } from "react";
import { Button, StateDot, Tag } from "@deepseek-ai/dsh-client-ui-primitives";
import type { ConfigPageForm } from "@deepseek-ai/dsh-client-ui-plugin-manager/client";
import type { ClientConnectionRpc } from "@deepseek-ai/dsh-client-connection/client";
import type { ModelSettingsStatus } from "../assets/model-settings-contract.js";
import type { AppleSpeechInstallProgress, AppleSpeechInstallResult, AppleSpeechLocaleStatus } from "../apple-speech/locale-contract.js";
import type { ModelSettingsLocaleKey, ModelSettingsTranslate } from "./model-settings-locales.js";
import { installAppleSpeechLocale, readAppleLocaleStatus } from "./model-settings-client.js";
import styles from "./ModelSettingsPage.module.css";

type Props = {
  form: ConfigPageForm | undefined;
  rpc: ClientConnectionRpc;
  t: ModelSettingsTranslate;
  models: ModelSettingsStatus | null;
};

const POLL_MS = 500;

/** Display name for a locale identifier; unknown identifiers fall back to the raw tag. */
export function appleLocaleLabel(identifier: string, t: ModelSettingsTranslate): string {
  if (identifier === "en_US") return t("appleLocaleEn");
  if (identifier === "zh_CN") return t("appleLocaleZh");
  return identifier;
}

/** Maps a Host install error code to the message the settings page shows. */
export function appleInstallErrorKey(code: string | null): ModelSettingsLocaleKey {
  switch (code) {
    case "LOCALE_NOT_ALLOWED": return "appleInstallNotAllowed";
    case "LOCALE_UNAVAILABLE": return "appleLocaleUnavailable";
    case "UNSUPPORTED_OS": return "appleUnsupportedOs";
    case "INSTALL_IN_PROGRESS": return "appleInstallInProgress";
    case "INSTALL_REQUEST_FAILED": return "appleInstallRequestFailed";
    case "INSTALL_NOT_COMPLETED": return "appleInstallNotCompleted";
    case "INSTALL_ABORTED": return "appleInstallAborted";
    case "INSTALL_TIMEOUT": return "appleInstallTimeout";
    default: return "appleInstallFailed";
  }
}

function engineOf(form: ConfigPageForm | undefined): string {
  const value = form?.state.value as Record<string, unknown> | undefined;
  return value?.asr_engine === "apple" ? "apple" : typeof value?.asr_engine === "string" ? value.asr_engine : "";
}

function acceptedLocaleOf(form: ConfigPageForm | undefined): string {
  const value = form?.state.value as Record<string, unknown> | undefined;
  return typeof value?.apple_speech_locale === "string" ? value.apple_speech_locale : "";
}

/**
 * The Apple section stays quiet unless it is relevant: either Apple Speech is
 * the selected engine, or this build can run it. A macOS 26+ machine sees the
 * locale pack controls before switching engines so installation can happen
 * first; a machine without the runtime sees nothing until Apple is selected,
 * where the section names the unavailable reason.
 */
export function AppleSpeechSettings(props: Props) {
  const visible = engineOf(props.form) === "apple" || props.models?.apple?.available === true;
  if (!visible) return null;
  return <AppleSpeechSettingsSection {...props} />;
}

function AppleSpeechSettingsSection({ form, rpc, t }: Props) {
  const [status, setStatus] = useState<AppleSpeechLocaleStatus | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [installingLocale, setInstallingLocale] = useState<string | null>(null);
  const [progress, setProgress] = useState<AppleSpeechInstallProgress | null>(null);
  const [actionError, setActionError] = useState<ModelSettingsLocaleKey | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const poll = async () => {
      let keepPolling = installingLocale !== null;
      try {
        const next = await readAppleLocaleStatus(rpc, controller.signal);
        if (stopped) return;
        setStatus(next);
        setLoadFailed(false);
        if (next.install !== null) {
          setProgress(next.install);
          keepPolling = true;
        }
      } catch {
        if (!stopped) setLoadFailed(true);
      }
      if (!stopped && keepPolling) timer = setTimeout(() => { void poll(); }, POLL_MS);
    };
    void poll();
    return () => {
      stopped = true;
      controller.abort();
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [rpc, refresh, installingLocale]);

  const accepted = acceptedLocaleOf(form);
  const value = draft ?? accepted;
  const writable = form?.state.writable === true && form.state.status === "ready";
  const busy = installingLocale !== null;

  const install = async (locale: string): Promise<void> => {
    if (busy) return;
    setInstallingLocale(locale);
    setProgress({ locale, fractionCompleted: 0 });
    setActionError(null);
    setErrorCode(null);
    try {
      const result: AppleSpeechInstallResult = await installAppleSpeechLocale(rpc, locale);
      setStatus(current => current === null ? current : {
        ...current,
        locales: current.locales.map(entry => entry.identifier === result.locale
          ? { ...entry, installed: true } : entry),
      });
    } catch (error) {
      const code = error instanceof Error ? error.message : "INSTALL_FAILED";
      setErrorCode(code);
      setActionError(appleInstallErrorKey(code));
    } finally {
      setProgress(null);
      setInstallingLocale(null);
      setRefresh(current => current + 1);
    }
  };

  const save = async (): Promise<void> => {
    if (form === undefined || draft === null || draft === accepted || !writable) return;
    const fence = form.state.revision;
    if (fence === undefined) return;
    setSaving(true);
    setActionError(null);
    setErrorCode(null);
    try {
      const saved = await form.mutate([{ op: "set", path: ["apple_speech_locale"], value: draft }], fence);
      if (saved) setDraft(null);
      else setActionError("conflict");
    } catch {
      setActionError("appleSaveFailed");
    } finally {
      setSaving(false);
    }
  };

  const shownError = actionError ?? (loadFailed && status === null ? "appleLoadFailed" : null);
  const percent = progress === null ? 0 : Math.max(0, Math.min(100, Math.round(progress.fractionCompleted * 100)));
  const installingLabel = installingLocale === null ? "" : appleLocaleLabel(installingLocale, t);

  return <section className={styles.card} aria-label={t("appleSpeech")}>
    <div className={styles.heading}>
      <div>
        <h4 className={styles.title}>{t("appleSpeech")}</h4>
        <p className={styles.description}>{t("appleSpeechDescription")}</p>
      </div>
    </div>
    {status === null ? (shownError === null ? <p className={styles.loading} role="status">
      <StateDot state="ongoing" />{t("appleLoading")}
    </p> : null) : !status.available ? <p className={styles.notice} role="status">
      <StateDot state="warning" />
      {status.reason === "OS_UNSUPPORTED"
        ? t("appleUnsupportedOs")
        : t("appleRuntimeUnavailable").replace("{reason}", status.reason ?? "RUNTIME_UNAVAILABLE")}
    </p> : status.locales.length === 0 ? <p className={styles.notice} role="status">
      <StateDot state="warning" />{t("appleNoLocales")}
    </p> : <>
      <div className={styles.modelBlock}>
        {status.locales.map(entry => <div key={entry.identifier} className={styles.modelRow}>
          <div className={styles.modelCopy}>
            <div className={styles.modelTitle}>
              <span className={styles.label}>{appleLocaleLabel(entry.identifier, t)}</span>
              <Tag tone={entry.installed ? "success" : "neutral"}>
                {t(entry.installed ? "appleLocaleInstalled" : "appleLocaleNotInstalled")}
              </Tag>
            </div>
          </div>
          {entry.installed ? null : <Button size="sm" variant="outline" disabled={busy}
            onClick={() => { void install(entry.identifier); }}>{t("appleInstall")}</Button>}
        </div>)}
      </div>
      {installingLocale !== null ? <div className={styles.downloadProgress} role="status">
        <div className={styles.progressHeading}>
          <span><StateDot state="ongoing" />
            {t("appleInstalling").replace("{locale}", installingLabel).replace("{percent}", String(percent))}
          </span>
        </div>
        <progress max={100} value={percent} aria-label={t("appleInstall")} />
      </div> : null}
      <div className={styles.downloadRouting}>
        <label>
          <span className={styles.label}>{t("appleLocale")}</span>
          <select value={value} disabled={!writable || saving || busy} aria-label={t("appleLocale")}
            onChange={event => setDraft(event.target.value === accepted ? null : event.target.value)}>
            <option value="" disabled>{t("appleLocalePlaceholder")}</option>
            {status.locales.map(entry => <option key={entry.identifier} value={entry.identifier}
              disabled={!entry.installed}>
              {appleLocaleLabel(entry.identifier, t)}{entry.installed ? "" : ` · ${t("appleLocaleNotInstalled")}`}
            </option>)}
          </select>
        </label>
        {writable ? null : <p className={styles.description}>{t("readOnly")}</p>}
      </div>
      <div className={styles.saveRow}>
        <Button size="sm" disabled={!writable || saving || busy || draft === null || draft === accepted}
          onClick={() => { void save(); }}>{saving ? t("saving") : t("save")}</Button>
      </div>
    </>}
    {shownError !== null ? <p className={styles.error} role="status" title={errorCode ?? undefined}>
      <StateDot state="error" />{t(shownError)}
    </p> : null}
  </section>;
}
