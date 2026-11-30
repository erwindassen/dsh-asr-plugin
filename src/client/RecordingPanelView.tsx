import { useEffect } from "react";
import { recordingErrorCopy } from "./recording-error-copy.js";
import { Button, Tooltip, StateDot, IconWarningOutlineRegular, IconRefreshOutlineRegular } from "@deepseek-ai/dsh-client-ui-primitives";
import type { StateDotState } from "@deepseek-ai/dsh-client-ui-primitives";
import type { AudioDeviceInventoryRpc, RecordingRpcControlPayload, RecordingRpcSegment, RecordingRpcView } from "../recording/rpc-contract.js";
import { durationClock } from "./meeting-reference-source.js";
import {
  duplicateSpeakerNames,
  speakerNameFor,
  SPEAKER_NAME_MAX_LENGTH,
} from "../transcripts/speaker-attribution.js";
import type { RecordingPendingAction, SpeakerAttribution, Translate } from "./RecordingPanel.js";
import type { MeetingIngestion, StoredMeetings } from "./use-stored-meetings.js";
import { freedLabel } from "./use-stored-meetings.js";
import type { UiAppearance } from "./appearance.js";
import { uiAppearanceStyle } from "./appearance.js";
import type { StoredMeetingRpcEntry } from "../recording/rpc-contract.js";
import { RecordingControls, RecordingIcon } from "./RecordingPanelControls.js";
import type { ConfigForm } from "@deepseek-ai/dsh-client-ui-settings/client";
import type { MeetingReferenceLocaleKey } from "./meeting-reference-locales.js";
import { RecognizerSelect } from "./RecognizerSelect.js";
import { useHostedPanelLayout } from "./hosted-panel-layout.js";
import styles from "./RecordingPanel.module.css";

export interface PanelViewProps {
  readonly attribution?: SpeakerAttribution | undefined;
  /** Typeface and text size chosen in the plugin settings. */
  readonly appearance?: UiAppearance | undefined;
  readonly exportNotice?: string | null;
  readonly exportTranscript?: () => Promise<void>;
  /** Opens the file picker; a dismissed picker resolves without a notice. */
  readonly importAudio?: () => Promise<void>;
  /** True only while an import call is in flight, so it can show progress. */
  readonly importPending?: boolean;
  readonly prepare?: (signal: AbortSignal) => Promise<void>;
  readonly hasRecordingHistory: boolean;
  readonly failure: string | null;
  readonly join: () => Promise<void>;
  readonly pending: boolean;
  readonly pendingAction: RecordingPendingAction;
  readonly preview: readonly RecordingRpcSegment[];
  readonly devices: AudioDeviceInventoryRpc | null;
  readonly refreshDevices: () => Promise<void>;
  readonly run: (payload: RecordingRpcControlPayload) => Promise<void>;
  readonly selectDevice: (track: "mic" | "system", uid: string) => Promise<void>;
  readonly selectedDevices: { readonly mic: string; readonly system: string };
  readonly settings?: ConfigForm<Record<string, unknown>> | undefined;
  readonly settingsRevision?: number | undefined;
  readonly translate: Translate;
  readonly view: RecordingRpcView | null;
  /** The stored meetings, their transcripts and their audio. */
  readonly stored?: StoredMeetings | undefined;
  /** The delete-audio confirmation, owned by the container. */
  readonly audioActions?: AudioActions | undefined;
}

function isActive(view: RecordingRpcView | null): boolean {
  return view?.phase === "starting" || view?.phase === "recording" || view?.phase === "finalizing";
}

function phaseState(view: RecordingRpcView | null): StateDotState {
  if (waitingForSound(view)) return "warning";
  if (isActive(view)) return "ongoing";
  if (view?.phase === "failed") return "error";
  if (view?.phase === "partial") return "warning";
  return view?.phase === "completed" ? "done" : "idle";
}

function waitingForSound(view: RecordingRpcView | null): boolean {
  return view?.phase === "recording" && (view.mic.requested || view.system.requested) &&
    ![view.mic, view.system].some(track => track.state === "on" && track.errorCode === null);
}

function freshness(view: RecordingRpcView | null, translate: Translate): string {
  if (view?.latestDraftAtMs === null || view?.latestDraftAtMs === undefined) return translate("panel.draftWaiting");
  return translate("panel.draftFresh", {
    seconds: String(Math.max(0, Math.round((Date.now() - view.latestDraftAtMs) / 1_000))),
  });
}

function RecordingStatus({ pendingAction, translate, view }: Pick<PanelViewProps, "pendingAction" | "translate" | "view">) {
  const time = view?.durationMs ?? view?.recordingElapsedMs;
  const phase = pendingAction === "start" ? "starting" : pendingAction === "stop" ? "finalizing" : view?.phase;
  const stopping = phase === "finalizing" && view?.recordingEndedAtMs == null;
  return <>
    <div className={styles.status} aria-live="polite">
      <span className={styles.phase}>
        {view?.phase === "completed" ? <RecordingIcon name="check" /> : <StateDot size={6} state={phaseState(view)} />}
        {phase === undefined ? translate("panel.phase.none") :
          stopping ? translate("panel.stopping") : phase === "recording" && waitingForSound(view) ? translate("panel.waitingForSound") : translate(`phase.${phase}`)}
      </span>
      {time !== null && time !== undefined && <span className={styles.hint}>{durationClock(time)}</span>}
    </div>
    {view !== null && <div className={styles.tracks}>
      {(["mic", "system"] as const).map(track => <span key={track}
        className={`${styles.chip} ${view[track].errorCode !== null ? styles.warning : ""}`}>
        {translate(track === "mic" ? "panel.mic" : "panel.system")} {translate(
          view[track].errorCode === "SYSTEM_AUDIO_NO_SIGNAL" ? "panel.track.noSignal" : `panel.track.${view[track].state}`)}
      </span>)}
    </div>}
  </>;
}

/**
 * The transcript under the meeting list: the stored one when a meeting is
 * selected, otherwise the live draft of the recording in progress.
 *
 * A stored transcript is read-only, so it never borrows the attribution editor's
 * in-progress names; it already carries the names the host resolved when it
 * assembled the page.
 * @param props - the panel props this section reads.
 * @returns the preview block.
 */
function Preview(props: Pick<PanelViewProps, "attribution" | "preview" | "stored" | "translate" | "view">) {
  const { attribution, translate, view } = props;
  const stored = props.stored?.transcript ?? null;
  const segments = stored === null
    ? props.preview.map(segment => ({
      key: String(segment.seq),
      atMs: segment.startMs,
      speaker: segment.speakerLabel === null
        ? null
        : speakerNameFor(segment.speakerLabel, attribution?.names ?? {}),
      text: segment.text,
    }))
    : stored.segments.map(segment => ({
      key: String(segment.seq),
      atMs: segment.startMs,
      // The host already applied the stored attribution to these names.
      speaker: segment.speakerLabel,
      text: segment.text,
    }));
  const empty = segments.length > 0
    ? null
    : stored === null
      ? (view === null ? "panel.readyHint" : "panel.draftWaiting")
      : "panel.storedEmptyTranscript";
  return <div className={styles.preview} aria-label={stored === null
    ? translate("panel.previewAria") : translate("panel.storedTitle")}>
    <div className={styles.previewHeading}>
      <span className={styles.previewTitle}>{stored === null
        ? translate("panel.previewAria") : translate("panel.storedTitle")}</span>
      <span className={styles.chip}>{translate("panel.previewSpeaker")}</span>
    </div>
    <div className={styles.segments}>
      {empty !== null && <span className={styles.hint}>{translate(empty)}</span>}
      {segments.map(segment => <div className={styles.segment} key={segment.key}>
        <span className={styles.segmentMeta}>{durationClock(segment.atMs)}
          {segment.speaker !== null && segment.speaker !== "" && ` · ${segment.speaker}`}</span>
        <span className={styles.text}>{segment.text}</span>
      </div>)}
    </div>
  </div>;
}

/**
 * Optional renaming of the detected speaker labels for the exported file. The
 * stored transcript keeps its labels; only the export applies the names.
 */
function SpeakerAttributionSection({ attribution, translate }: Pick<PanelViewProps, "attribution" | "translate">) {
  if (attribution === undefined || attribution.labels.length === 0) return null;
  const { failure, labels, names, saving, update } = attribution;
  const duplicates = duplicateSpeakerNames(labels, names);
  return <>
    <details className={styles.attribution}>
      <summary className={styles.attributionSummary}>{translate("panel.attribution")}</summary>
      <p className={styles.hint}>{translate("panel.attributionHint")}</p>
      <div className={styles.attributionFields}>
        {labels.map(label => <label className={styles.attributionField} key={label}>
          <span className={styles.attributionLabel}>{label}</span>
          <input className={styles.attributionInput} type="text" value={names[label] ?? ""}
            aria-label={label} placeholder={label} maxLength={SPEAKER_NAME_MAX_LENGTH} spellCheck={false}
            onChange={event => update(label, event.target.value)} />
        </label>)}
      </div>
      {duplicates.length > 0 && <p className={`${styles.hint} ${styles.warning}`} role="status">
        {translate("panel.attributionDuplicate", { names: duplicates.join(" · ") })}
      </p>}
      {saving && <p className={styles.hint} role="status">{translate("panel.attributionSaving")}</p>}
    </details>
    {failure !== null && <p className={styles.attributionError} role="alert">
      {translate(failure.action === "load" ? "panel.attributionLoadFailed" : "panel.attributionSaveFailed")}
    </p>}
  </>;
}

/**
 * The state a stored meeting is in right now, as the list chip shows it. The
 * live facts win over the stored ones: a meeting that is being recorded or
 * transcribed is not "not processed".
 */
export function meetingState(entry: StoredMeetingRpcEntry): {
  readonly key: "panel.state.recording" | "panel.state.transcribing" | "panel.state.ingested"
    | "panel.state.failed" | "panel.state.idle";
  readonly tone: StateDotState;
} {
  if (entry.recording) return { key: "panel.state.recording", tone: "ongoing" };
  if (entry.transcribing) return { key: "panel.state.transcribing", tone: "ongoing" };
  if (entry.ingestion.state === "running") return { key: "panel.state.transcribing", tone: "ongoing" };
  const ingested = entry.ingested_transcript_version !== null
    && entry.ingested_transcript_version >= entry.transcript_version;
  if (entry.ingestion.state === "failed") return { key: "panel.state.failed", tone: "error" };
  if (ingested) return { key: "panel.state.ingested", tone: "done" };
  return { key: "panel.state.idle", tone: "idle" };
}

/**
 * The three actions of a stored transcript: reveal the audio if it still
 * exists, delete it irreversibly once the user says so twice, and ingest the
 * committed transcript into the knowledge base.
 */
/**
 * Whether the save button has a transcript to read: the stored meeting on
 * screen, or a live one whose transcript is already committed.
 * @param props - the panel props.
 * @returns whether saving can do anything.
 */
function hasTranscript(props: Pick<PanelViewProps, "stored" | "view">): boolean {
  if (props.stored?.transcript != null) return true;
  return props.view?.transcriptVersion != null;
}

function StoredTranscriptHeader({ actions, stored, translate }: {
  readonly actions: AudioActions | undefined;
  readonly stored: StoredMeetings;
  readonly translate: Translate;
}) {
  const transcript = stored.transcript;
  if (transcript === null) return null;
  const audio = transcript.audio;
  const ingestion = stored.ingestion;
  const canIngest = !ingestion.running && transcript.transcript_version >= 1;
  const confirmingDelete = actions?.confirmingDelete ?? false;
  const deleteLabel = actions?.deleteLabel ?? confirmAudioDelete(false, translate);
  return <section className={styles.section} aria-label={translate("panel.section.preview")}>
    <div className={styles.sectionHeading}>
      <span>{translate("panel.section.preview")}</span>
      <span className={styles.chip}>{translate("panel.storedVersion", { version: String(transcript.transcript_version) })}</span>
    </div>
    <div className={styles.audioActions}>
      <Tooltip label={audio.present ? translate("panel.audioOpen") : translate("panel.audioMissing")}>
        <Button size="sm" className={styles.utility} aria-label={translate("panel.audioOpen")}
          icon={<RecordingIcon name="audioOff" />} disabled={!audio.present}
          onClick={() => void stored.openAudio()} />
      </Tooltip>
      <Tooltip label={audio.present ? deleteLabel : translate("panel.audioMissing")}>
        <Button size="sm" className={styles.utility} aria-label={deleteLabel} icon={<RecordingIcon name="trash" />}
          disabled={!audio.present || !audio.removable}
          onClick={() => actions?.requestDelete()} />
      </Tooltip>
      <span className={styles.spacer} />
      <Tooltip label={translate(canIngest ? "panel.ingest" : "panel.ingestUnavailable")}>
        <Button size="sm" variant="ghost" className={styles.ingestControl} aria-label={translate("panel.ingest")}
          aria-busy={ingestion.running} disabled={!canIngest}
          onClick={() => void ingestion.start()}>
          {ingestion.running ? <span className={styles.spinner} aria-hidden="true" /> : <RecordingIcon name="ingest" />}
        </Button>
      </Tooltip>
    </div>
    {confirmingDelete && audio.present && <p className={`${styles.hint} ${styles.warning}`} role="status">{deleteLabel}</p>}
    {stored.freedBytes !== null && <p className={styles.hint} role="status">{freedLabel(stored.freedBytes, translate)}</p>}
    {(stored.audioFailure !== null) && <p className={styles.attributionError} role="alert">
      {translate(stored.audioFailure === "delete" ? "panel.audioDeleteFailed" : "panel.audioRevealFailed")}
    </p>}
    {ingestion.failure !== null && <p className={styles.attributionError} role="alert">
      {translate(ingestionFailureKey(ingestion.failure))}
      {ingestion.detail !== null && <span className={styles.hint}> {ingestion.detail}</span>}
    </p>}
    {stored.transcriptLoading && <p className={styles.hint}>{translate("panel.meetingsLoading")}</p>}
    {stored.transcriptError !== null && !stored.transcriptLoading
      && <p className={styles.attributionError} role="alert">{translate("panel.transcriptFailed")}</p>}
  </section>;
}

/**
 * Ask, then delete: the meeting and its audio go, the knowledge base stays.
 * @param entry - the row the trash belongs to.
 * @param stored - the list actions.
 * @param translate - panel copy.
 */
async function confirmMeetingDelete(
  entry: StoredMeetingRpcEntry, stored: StoredMeetings, translate: Translate,
): Promise<void> {
  const title = entry.title || translate("panel.untitled");
  const asked = typeof window === "undefined" ? true
    : window.confirm(`${translate("panel.deleteMeeting")}: ${title}\n\n${translate("panel.deleteMeetingConfirm")}`);
  if (!asked) return;
  await stored.deleteMeeting(entry.meeting_id);
}

function elapsedSeconds(startedAtMs: number | null): string | null {
  if (startedAtMs === null) return null;
  return String(Math.max(0, Math.round((Date.now() - startedAtMs) / 1_000)));
}

function MeetingRow({ entry, onDelete, onSelect, selected, translate }: {
  readonly entry: StoredMeetingRpcEntry;
  readonly onDelete: (entry: StoredMeetingRpcEntry) => void;
  readonly onSelect: () => void;
  readonly selected: boolean;
  readonly translate: Translate;
}) {
  const state = meetingState(entry);
  const runningSince = entry.ingestion.state === "running" ? elapsedSeconds(entry.ingestion.started_at_ms) : null;
  const date = entry.started_at === null ? null : new Date(entry.started_at).toLocaleString();
  // The row is a list option built from two buttons: the body selects, the trash
  // deletes. A button inside a button is invalid, so they are siblings.
  return <div role="option" aria-selected={selected} className={styles.meetingRow}
    data-selected={selected ? "true" : undefined}>
    <button type="button" className={styles.meetingSelect} onClick={onSelect}>
      <span className={styles.meetingTitle}>{entry.title || translate("panel.untitled")}</span>
      <span className={styles.meetingFacts}>
        {date !== null && <span>{date}</span>}
        {entry.duration_ms !== null && <span>{durationClock(entry.duration_ms)}</span>}
      </span>
      <span className={styles.meetingState} data-tone={state.tone}>
        <StateDot size={6} state={state.tone} />{translate(state.key)}
        {runningSince !== null && <span className={styles.hint}> · {translate("panel.runningFor", { seconds: runningSince })}</span>}
      </span>
    </button>
    <Button size="sm" className={styles.meetingDelete} variant="ghost"
      aria-label={`${translate("panel.deleteMeeting")}: ${entry.title || translate("panel.untitled")}`}
      title={translate("panel.deleteMeetingConfirm")}
      icon={<RecordingIcon name="trash" />}
      onClick={() => onDelete(entry)} />
  </div>;
}

/**
 * The stored meetings, newest first. The list is pushed to: an invalidation
 * event re-reads it, so a meeting that ends or is ingested appears without the
 * user doing anything.
 */
function StoredMeetingsSection({ stored, translate, view }: {
  readonly stored: StoredMeetings;
  readonly translate: Translate;
  readonly view: RecordingRpcView | null;
}) {
  return <section className={styles.section} aria-label={translate("panel.section.meetings")}>
    <div className={styles.sectionHeading}>
      <span>{translate("panel.section.meetings")}</span>
      <Button size="sm" className={styles.utility} aria-label={translate("panel.refreshMeetings")}
        icon={<IconRefreshOutlineRegular />} onClick={stored.reload} />
    </div>
    <div className={styles.meetingList} role="listbox" aria-label={translate("panel.section.meetings")}>
      {stored.loading && stored.entries.length === 0 && <span className={styles.hint}>{translate("panel.meetingsLoading")}</span>}
      {stored.error && <span className={`${styles.hint} ${styles.warning}`} role="alert">{translate("panel.meetingsFailed")}</span>}
      {!stored.loading && !stored.error && stored.entries.length === 0
        && <span className={styles.hint}>{translate("panel.meetingsEmpty")}</span>}
      {stored.entries.map(entry => <MeetingRow key={entry.meeting_id} entry={entry} translate={translate}
        selected={entry.meeting_id === stored.transcript?.meeting_id}
        onDelete={request => void confirmMeetingDelete(request, stored, translate)}
        onSelect={() => stored.select(entry.meeting_id)} />)}
    </div>
    {stored.meetingFailure !== null && <span className={`${styles.hint} ${styles.warning}`} role="alert">
      {stored.meetingFailure}
    </span>}
    {view !== null && isActive(view) && <span className={styles.hint}>{translate("panel.meetingsLiveHint")}</span>}
  </section>;
}

/** What the transcript header offers, and the labels each action carries now. */
export interface AudioActions {
  readonly confirmingDelete: boolean;
  readonly deleteLabel: string;
  readonly requestDelete: () => void;
}

function confirmAudioDelete(confirming: boolean, translate: Translate): string {
  return confirming ? translate("panel.audioDeleteConfirm") : translate("panel.audioDelete");
}

function ingestionFailureKey(failure: MeetingIngestion["failure"]): MeetingReferenceLocaleKey {
  if (failure === "notConfigured") return "panel.ingestNotConfigured";
  if (failure === "noTranscript") return "panel.ingestNoTranscript";
  if (failure === "busy") return "panel.ingestBusy";
  if (failure === "noModel") return "panel.ingestNoModel";
  return "panel.ingestFailed";
}

function FooterStatus({ translate, view }: Pick<PanelViewProps, "translate" | "view">) {
  const text = isActive(view) ? view?.draftStale ? translate("panel.draftStale") : freshness(view, translate)
    : view?.finalizationMs === null || view?.finalizationMs === undefined ? translate("panel.previewHint")
      : translate("panel.finalization", { seconds: String(Math.round(view.finalizationMs / 100) / 10) });
  return <span className={`${styles.hint} ${view?.draftStale ? styles.warning : ""}`}>{text}</span>;
}

export function RecordingPanelView(props: PanelViewProps) {
  const { translate } = props;
  const codes = [...new Set([props.failure, props.view?.mic.errorCode, props.view?.system.errorCode]
    .filter((code): code is string => code != null))];
  const noSignal = codes.length === 1 && codes[0] === "SYSTEM_AUDIO_NO_SIGNAL";
  const failure = codes.length === 0 ? null : [...new Set(codes.map(code => recordingErrorCopy(code, translate)))].join("\n");
  // The column supplies width and height; the panel only decides whether its body shows.
  const layout = useHostedPanelLayout();
  useEffect(() => {
    if (!layout.expanded || props.prepare === undefined) return;
    const controller = new AbortController();
    void props.prepare(controller.signal).catch(() => undefined);
    return () => controller.abort();
  }, [layout.expanded, props.prepare]);
  const toggleLabel = translate(layout.expanded ? "panel.collapse" : "panel.expand");
  return <section className={styles.panel} data-expanded={layout.expanded}
    style={uiAppearanceStyle(props.appearance ?? { family: "", scale: 1 })} aria-label={translate("panel.aria")}>
    <header className={styles.header}>
      <RecordingControls {...props} />
      <span className={styles.spacer} />
      <RecognizerSelect revision={props.settingsRevision} settings={props.settings} translate={translate} />
      {failure !== null && <Tooltip label={failure}>
        <Button size="sm" className={`${styles.errorControl} ${noSignal ? styles.noSignal : ""}`} aria-label={failure}
          icon={<IconWarningOutlineRegular />} onClick={() => !layout.expanded && layout.toggle()} />
      </Tooltip>}
      <Button className={styles.toggle} aria-label={toggleLabel} aria-expanded={layout.expanded}
        onClick={layout.toggle}><RecordingIcon name={layout.expanded ? "collapse" : "expand"} /></Button>
    </header>
    {/* Collapsing hides the body; it never unmounts it, so drafts and edits survive.
        A collapsed body also leaves the accessibility tree and the tab order. */}
    <div className={styles.collapsedBody} hidden={!layout.expanded}
      aria-hidden={layout.expanded ? undefined : true} data-collapsed={!layout.expanded}>
      <div className={styles.body}>
        <RecordingStatus {...props} />
        {failure !== null && <div className={`${styles.error} ${noSignal ? styles.noSignal : ""}`} role="alert">{failure}</div>}
        {codes.some(code => /^[A-Z][A-Z0-9_]{0,99}$/.test(code)) && <details><summary>{translate("panel.error.details")}</summary>
          <code>{codes.filter(code => /^[A-Z][A-Z0-9_]{0,99}$/.test(code)).join(" · ")}</code></details>}
        {props.stored !== undefined && <StoredMeetingsSection stored={props.stored} translate={translate} view={props.view} />}
        {props.stored?.transcript != null
          && <StoredTranscriptHeader actions={props.audioActions} stored={props.stored} translate={translate} />}
        <Preview {...props} />
        <SpeakerAttributionSection attribution={props.attribution} translate={translate} />
      </div>
      <footer className={styles.footer}>
        {props.exportNotice != null && <span className={styles.hint}>{props.exportNotice}</span>}
        <FooterStatus {...props} />
        <Tooltip label={translate("panel.exportHint")}>
          <Button size="sm" className={styles.utility} aria-label={props.pendingAction === "export"
            ? translate("panel.exporting") : translate("panel.export")} icon={<RecordingIcon name="export" />}
            aria-busy={props.pendingAction === "export"}
            disabled={props.exportTranscript === undefined || props.pending || !hasTranscript(props)}
            onClick={() => void props.exportTranscript?.()} />
        </Tooltip>
        <Tooltip label={translate("panel.reset")}>
          <Button size="sm" className={styles.utility} aria-label={translate("panel.reset")} icon={<IconRefreshOutlineRegular />} onClick={layout.reset} />
        </Tooltip>
      </footer>
    </div>
  </section>;
}
