import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import type { ClientConnectionRpc } from "@deepseek-ai/dsh-client-connection/client";
import type { ConfigForm } from "@deepseek-ai/dsh-client-ui-settings/client";
import type { AudioDeviceInventoryRpc } from "../recording/rpc-contract.js";

function recordOrEmpty(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
}

import type {
  RecordingRpcControlPayload,
  RecordingRpcSegment,
  RecordingRpcView,
} from "../recording/rpc-contract.js";
import type { MeetingReferenceLocaleKey } from "./meeting-reference-locales.js";
import {
  assignedSpeakerNames,
  normalizeSpeakerName,
  type SpeakerNameMap,
} from "../transcripts/speaker-attribution.js";
import { RecordingPanelView, type AudioActions } from "./RecordingPanelView.js";
import { useStoredMeetings, type StoredMeetings } from "./use-stored-meetings.js";
import { RecordingRpcClient } from "./recording-rpc-client.js";
import { readUiAppearance } from "./appearance.js";

const POLL_MS = 2_000;
const SPEAKER_SAVE_DELAY_MS = 400;

export type RecordingPendingAction = RecordingRpcControlPayload["action"] | "export" | "join" | null;

export type Translate = (
  key: MeetingReferenceLocaleKey,
  params?: Readonly<Record<string, string>>,
) => string;

export interface RecordingReferenceActions {
  join(view: RecordingRpcView | null): Promise<void>;
  observeRecording(view: RecordingRpcView | null): void;
  recordingStarted(view: RecordingRpcView, sessionId?: string): Promise<void>;
}

interface LocaleFace {
  getSnapshot(): { readonly revision: number };
  subscribe(listener: () => void): () => void;
}

function trackError(view: RecordingRpcView | null): string | null {
  if (view?.mic.errorCode !== null && view?.mic.errorCode !== undefined) return view.mic.errorCode;
  if (view?.system.errorCode !== null && view?.system.errorCode !== undefined) return view.system.errorCode;
  return view?.errorCode ?? null;
}

interface RecordingPanelProps {
  readonly currentSessionId: () => string | undefined;
  readonly locale: LocaleFace;
  readonly references: RecordingReferenceActions;
  readonly rpc: ClientConnectionRpc;
  readonly settings?: ConfigForm<Record<string, unknown>>;
  readonly translate: Translate;
  /**
   * Receives the panel's latest snapshot. The host uses it to open DSH's right
   * column when a recording starts; it never changes what the panel renders.
   */
  readonly onSnapshot?: (view: RecordingRpcView | null) => void;
}

function useRecordingSnapshot(client: RecordingRpcClient, references: RecordingReferenceActions,
  onSnapshot?: (view: RecordingRpcView | null) => void) {
  const mounted = useRef(true);
  const [view, setView] = useState<RecordingRpcView | null>(null);
  const [hasRecordingHistory, setHasRecordingHistory] = useState(false);
  const [preview, setPreview] = useState<readonly RecordingRpcSegment[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const latestRefresh = useRef(0);
  const refresh = useCallback(async (signal?: AbortSignal) => {
    const request = ++latestRefresh.current;
    const state = await client.state(signal);
    if (!mounted.current || request !== latestRefresh.current) return;
    setReadError(null);
    setView(state.recording);
    setPreview(state.preview);
    setHasRecordingHistory(state.hasRecordingHistory);
    references.observeRecording(state.recording);
    onSnapshot?.(state.recording);
  }, [client, onSnapshot, references]);

  useEffect(() => {
    mounted.current = true;
    const controller = new AbortController();
    const tick = () => void refresh(controller.signal).catch((cause: unknown) => {
      if (mounted.current && !controller.signal.aborted) {
        setReadError(cause instanceof Error ? cause.message : "ENGINE_FAILURE");
      }
    });
    tick();
    const timer = setInterval(tick, POLL_MS);
    return () => {
      mounted.current = false;
      controller.abort();
      clearInterval(timer);
    };
  }, [refresh]);
  return { error: error ?? readError, hasRecordingHistory, mounted, preview, refresh, setError, setView, view };
}

/**
 * Delete-audio needs two presses. The first only changes the label; the second
 * runs. A new meeting resets it, so a confirmation never carries across rows.
 */
function useAudioActions(
  stored: Pick<StoredMeetings, "deleteAudio">,
  confirmingDelete: boolean,
  setConfirmingDelete: (value: boolean) => void,
  translate: Translate,
): AudioActions {
  return {
    confirmingDelete,
    deleteLabel: translate(confirmingDelete ? "panel.audioDeleteConfirm" : "panel.audioDelete"),
    requestDelete: () => {
      if (!confirmingDelete) { setConfirmingDelete(true); return; }
      setConfirmingDelete(false);
      void stored.deleteAudio();
    },
  };
}

function useRecordingControl(options: {
  readonly client: RecordingRpcClient;
  readonly currentSessionId: () => string | undefined;
  readonly mounted: React.RefObject<boolean>;
  readonly references: RecordingReferenceActions;
  readonly refresh: (signal?: AbortSignal) => Promise<void>;
  readonly setError: (value: string | null) => void;
  readonly setPending: (value: RecordingPendingAction) => void;
  readonly setView: (value: RecordingRpcView) => void;
}) {
  const generation = useRef(0);
  return useCallback(async (payload: RecordingRpcControlPayload) => {
    const request = ++generation.current;
    let settled = false;
    const { client, currentSessionId, mounted, references, refresh } = options;
    const startSessionId = payload.action === "start" ? currentSessionId() : undefined;
    options.setPending(payload.action);
    options.setError(null);
    try {
      const next = await client.control(payload);
      if (!mounted.current) return;
      options.setView(next);
      options.setPending(null);
      settled = true;
      if (payload.action === "start") await references.recordingStarted(next, startSessionId);
      else references.observeRecording(next);
      await refresh();
    } catch (cause) {
      if (mounted.current && generation.current === request) options.setError(cause instanceof Error ? cause.message : "ENGINE_FAILURE");
    } finally {
      if (mounted.current && !settled && generation.current === request) options.setPending(null);
    }
  }, [options]);
}

function useJoinReference(options: {
  readonly mounted: React.RefObject<boolean>;
  readonly references: RecordingReferenceActions;
  readonly setError: (value: string | null) => void;
  readonly setPending: (value: RecordingPendingAction) => void;
  readonly translate: Translate;
  readonly view: RecordingRpcView | null;
}) {
  return useCallback(async () => {
    options.setPending("join");
    options.setError(null);
    try {
      await options.references.join(options.view);
    } catch (cause) {
      if (options.mounted.current) {
        const code = cause instanceof Error ? cause.message : "ENGINE_FAILURE";
        options.setError(code === "NO_SESSION_AVAILABLE" ? options.translate("panel.noSession") : code);
      }
    } finally {
      if (options.mounted.current) options.setPending(null);
    }
  }, [options]);
}

export interface SpeakerAttributionFailure {
  readonly action: "load" | "save";
  readonly code: string;
}

export interface SpeakerAttribution {
  readonly labels: readonly string[];
  readonly names: SpeakerNameMap;
  readonly saving: boolean;
  readonly failure: SpeakerAttributionFailure | null;
  readonly update: (label: string, name: string) => void;
}

interface ImportAudioOptions {
  readonly client: RecordingRpcClient;
  readonly mounted: React.RefObject<boolean>;
  /** The stored-meetings controller; a committed import must appear at once. */
  readonly reloadMeetings: () => void;
  readonly setError: (value: string | null) => void;
  readonly setImportPending: (value: boolean) => void;
}

/**
 * Imports one audio file through the shell's picker. The list is reloaded here
 * rather than left to the `meetings/changed` event, so the new meeting is on
 * screen as soon as the call returns. A dismissed picker is not an error, so it
 * leaves the panel exactly as it was.
 */
export function useAudioImport(options: ImportAudioOptions) {
  return useCallback(async () => {
    options.setImportPending(true);
    options.setError(null);
    try {
      const result = await options.client.importAudio();
      if (!options.mounted.current) return;
      if (result.outcome === "imported") options.reloadMeetings();
    } catch (cause) {
      if (!options.mounted.current) return;
      const code = cause instanceof Error ? cause.message : "ENGINE_FAILURE";
      options.setError(code);
    } finally {
      if (options.mounted.current) options.setImportPending(false);
    }
  }, [options]);
}

interface SpeakerAttributionOptions {
  readonly client: RecordingRpcClient;
  readonly labels: readonly string[];
  readonly meetingId: string | null;
  readonly mounted: React.RefObject<boolean>;
}

function errorCode(cause: unknown): string {
  return cause instanceof Error ? cause.message : "ENGINE_FAILURE";
}

function sameSpeakerNames(left: SpeakerNameMap, right: SpeakerNameMap): boolean {
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every(key => left[key] === right[key]);
}

/** Distinct speaker labels of the visible draft, in first-appearance order. */
export function speakerLabels(preview: readonly RecordingRpcSegment[]): readonly string[] {
  const seen = new Set<string>();
  const labels: string[] = [];
  for (const segment of preview) {
    const label = segment.speakerLabel;
    if (label === null || label === "" || seen.has(label)) continue;
    seen.add(label);
    labels.push(label);
  }
  return labels;
}

/**
 * A stored name wins over the local text unless the local text is an unsaved
 * edit, so a reload triggered by new segments cannot discard typing.
 */
function mergeStoredSpeakerNames(
  stored: SpeakerNameMap,
  local: SpeakerNameMap,
  saved: SpeakerNameMap,
  labels: readonly string[],
): Record<string, string> {
  const merged: Record<string, string> = {};
  for (const label of labels) {
    const current = local[label] ?? "";
    const edited = current !== "" && normalizeSpeakerName(current) !== (saved[label] ?? "");
    const value = edited ? current : (stored[label] ?? "");
    if (value !== "") merged[label] = value;
  }
  return merged;
}

/**
 * Keeps the names typed for the current draft in sync with the stored
 * attribution: loads on a new meeting or new labels and saves edits after a
 * short pause, so typing does not produce one request per keystroke.
 */
export function useSpeakerAttribution(options: SpeakerAttributionOptions): SpeakerAttribution {
  const { client, labels, meetingId, mounted } = options;
  const labelsKey = labels.join("\u0000");
  const loadKey = meetingId === null ? null : `${meetingId}\u0000${labelsKey}`;
  const [names, setNames] = useState<SpeakerNameMap>({});
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<SpeakerAttributionFailure | null>(null);
  const [readyKey, setReadyKey] = useState<string | null>(null);
  const lastSaved = useRef<SpeakerNameMap>({});
  const lastMeetingId = useRef<string | null>(null);

  useEffect(() => {
    if (meetingId === null || loadKey === null) {
      lastMeetingId.current = null;
      lastSaved.current = {};
      setNames({});
      setSaving(false);
      setFailure(null);
      setReadyKey(null);
      return undefined;
    }
    const controller = new AbortController();
    if (lastMeetingId.current !== meetingId) {
      lastMeetingId.current = meetingId;
      lastSaved.current = {};
      setNames({});
    }
    setReadyKey(null);
    void client.speakerNames({ meeting_id: meetingId }, controller.signal).then(result => {
      if (!mounted.current || controller.signal.aborted) return;
      const previous = lastSaved.current;
      lastSaved.current = assignedSpeakerNames(labels, result.speaker_names);
      setNames(current => mergeStoredSpeakerNames(result.speaker_names, current, previous, labels));
      setFailure(null);
      setReadyKey(loadKey);
    }).catch(cause => {
      if (!mounted.current || controller.signal.aborted) return;
      setFailure({ action: "load", code: errorCode(cause) });
      setReadyKey(loadKey);
    });
    return () => controller.abort();
  }, [client, labelsKey, loadKey, meetingId, mounted]);

  const assigned = useMemo(
    () => assignedSpeakerNames(labels, names),
    [labelsKey, names],
  );

  useEffect(() => {
    if (meetingId === null || loadKey === null || readyKey !== loadKey) return undefined;
    if (sameSpeakerNames(assigned, lastSaved.current)) return undefined;
    const controller = new AbortController();
    setFailure(current => current?.action === "save" ? null : current);
    const timer = setTimeout(() => {
      if (!mounted.current || controller.signal.aborted) return;
      setSaving(true);
      void client.saveSpeakerNames({ meeting_id: meetingId, speaker_names: assigned }, controller.signal)
        .then(result => {
          if (!mounted.current || controller.signal.aborted) return;
          lastSaved.current = assignedSpeakerNames(labels, result.speaker_names);
          setSaving(false);
          setFailure(null);
        })
        .catch(cause => {
          if (!mounted.current || controller.signal.aborted) return;
          setSaving(false);
          setFailure({ action: "save", code: errorCode(cause) });
        });
    }, SPEAKER_SAVE_DELAY_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
      if (mounted.current) setSaving(false);
    };
  }, [assigned, client, loadKey, meetingId, mounted, readyKey]);

  // Closing the panel inside the debounce window must not throw a rename away:
  // the map that is still waiting for its timer is flushed once on unmount.
  const pendingSave = useRef<{ readonly meetingId: string; readonly names: SpeakerNameMap } | null>(null);
  pendingSave.current = meetingId === null || readyKey !== loadKey
    ? null
    : { meetingId, names: assigned };
  useEffect(() => () => {
    const pending = pendingSave.current;
    if (pending === null || sameSpeakerNames(pending.names, lastSaved.current)) return;
    void client.saveSpeakerNames({ meeting_id: pending.meetingId, speaker_names: pending.names })
      .catch(() => undefined);
  }, [client]);

  const update = useCallback((label: string, name: string) => {
    setNames(current => {
      const next: Record<string, string> = { ...current };
      if (name === "") delete next[label];
      else next[label] = name;
      return next;
    });
  }, []);

  return { labels, names, saving, failure, update };
}

interface TranscriptExportOptions {
  readonly client: RecordingRpcClient;
  readonly labels: readonly string[];
  readonly mounted: React.RefObject<boolean>;
  readonly setError: (value: string | null) => void;
  readonly setNotice: (value: string | null) => void;
  readonly setPending: (value: RecordingPendingAction) => void;
  readonly settings: ConfigForm<Record<string, unknown>> | undefined;
  readonly speakerNames: SpeakerNameMap;
  /** The meeting whose transcript is on screen: the stored one, else the live one. */
  readonly meetingId: string | null;
  readonly translate: Translate;
}

/**
 * Exports the committed Markdown transcript. The configured folder is used by
 * default; modifier-click asks for a folder and remembers it, so the first
 * export also configures the plugin setting. Renamed speakers are sent along,
 * and an untouched map leaves the payload exactly as before.
 */
export function useTranscriptExport(options: TranscriptExportOptions) {
  // Saving always opens the dialog and asks for one file, so there is no
  // "default folder" and no modifier: the host always shows the picker.
  return useCallback(async () => {
    const meetingId = options.meetingId;
    if (meetingId === null) return;
    const speakerNames = assignedSpeakerNames(options.labels, options.speakerNames);
    options.setPending("export");
    options.setError(null);
    options.setNotice(null);
    try {
      const result = await options.client.exportTranscript({
        destination: "choose",
        format: "md",
        include_speakers: true,
        include_timestamps: true,
        meeting_id: meetingId,
        ...(Object.keys(speakerNames).length === 0 ? {} : { speaker_names: speakerNames }),
      });
      if (!options.mounted.current) return;
      options.setNotice(options.translate("panel.exportSaved", { path: result.output_path }));
    } catch (cause) {
      if (!options.mounted.current) return;
      const code = cause instanceof Error ? cause.message : "ENGINE_FAILURE";
      options.setError(code);
    } finally {
      if (options.mounted.current) options.setPending(null);
    }
  }, [options]);
}

export function RecordingPanel(props: RecordingPanelProps) {
  const { currentSessionId, locale, onSnapshot, references, rpc, settings, translate } = props;
  useSyncExternalStore(listener => locale.subscribe(listener), () => locale.getSnapshot());
  const client = useMemo(() => new RecordingRpcClient(rpc), [rpc]);
  const snapshot = useRecordingSnapshot(client, references, onSnapshot);
  const prepare = useCallback((signal: AbortSignal) => client.prepareModels(signal), [client]);
  const [pendingAction, setPending] = useState<RecordingPendingAction>(null);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  // Importing is not a transport action: it must not read as a run in flight,
  // but every other panel action blocks it and it blocks them in turn.
  const [importPending, setImportPending] = useState(false);
  useEffect(() => {
    if (pendingAction !== "stop") return;
    const controller = new AbortController();
    const timer = setInterval(() => void snapshot.refresh(controller.signal).catch(() => undefined), 200);
    return () => { controller.abort(); clearInterval(timer); };
  }, [pendingAction, snapshot.refresh]);
  const run = useRecordingControl({
    client, currentSessionId, mounted: snapshot.mounted, references,
    refresh: snapshot.refresh, setError: snapshot.setError, setPending, setView: snapshot.setView,
  });
  const join = useJoinReference({
    mounted: snapshot.mounted, references, setError: snapshot.setError,
    setPending, translate, view: snapshot.view?.recordingStartedAtMs === null ? null : snapshot.view,
  });
  const configSubscribe = useCallback(
    (listener: () => void) => settings?.subscribe(listener) ?? (() => undefined),
    [settings],
  );
  const configSnapshot = useCallback(() => settings?.getSnapshot() ?? null, [settings]);
  const settingsSnapshot = useSyncExternalStore(configSubscribe, configSnapshot);
  const [devices, setDevices] = useState<AudioDeviceInventoryRpc | null>(null);
  const refreshDevices = useCallback(async () => {
    try { setDevices(await client.listDevices()); }
    catch { setDevices(null); }
  }, [client]);
  useEffect(() => { void refreshDevices(); }, [refreshDevices]);
  const selectDevice = useCallback(async (track: "mic" | "system", uid: string) => {
    const current = settings?.getSnapshot();
    if (settings === undefined || current === null || current === undefined) return;
    await settings.mutate([{ op: "set", path: [track === "mic" ? "mic_device_uid" : "system_device_uid"], value: uid }],
      current.revision);
  }, [settings]);
  const configValues = recordOrEmpty(settingsSnapshot?.value);
  const selectedDevices = useMemo(() => ({
    mic: typeof configValues.mic_device_uid === "string" ? configValues.mic_device_uid : "",
    system: typeof configValues.system_device_uid === "string" ? configValues.system_device_uid : "",
  }), [configValues]);
  const labels = useMemo(() => speakerLabels(snapshot.preview), [snapshot.preview]);
  const attribution = useSpeakerAttribution({
    client, labels, meetingId: snapshot.view?.meetingId ?? null, mounted: snapshot.mounted,
  });
  const failure = snapshot.error ?? trackError(snapshot.view);
  // The list follows the host's invalidation events; the container's own poll
  // only settles the live view, so every render is a cheap read, not a re-read
  // of every transcript. These hooks stay here rather than in the view so the
  // view stays a function of its props.
  const stored = useStoredMeetings({
    client, mounted: snapshot.mounted, active: true,
    recordingPhase: snapshot.view?.phase ?? null, translate,
  });
  const importAudio = useAudioImport({
    client, mounted: snapshot.mounted, reloadMeetings: stored.reload, setError: snapshot.setError, setImportPending,
  });
  const exportTranscript = useTranscriptExport({
    client, labels, mounted: snapshot.mounted, setError: snapshot.setError, setNotice: setExportNotice,
    setPending, settings, speakerNames: attribution.names, translate,
    // The transcript on screen: a selected stored meeting, else the live one.
    meetingId: stored.transcript?.meeting_id ?? snapshot.view?.meetingId ?? null,
  });
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  useEffect(() => { setConfirmingDelete(false); }, [stored.transcript?.meeting_id]);
  const audioActions = useAudioActions(stored, confirmingDelete, setConfirmingDelete, translate);
  const appearance = useMemo(() => readUiAppearance(settingsSnapshot?.value), [settingsSnapshot?.value]);
  return <RecordingPanelView appearance={appearance} audioActions={audioActions} stored={stored}
    devices={devices} exportNotice={exportNotice} exportTranscript={exportTranscript}
    importAudio={importAudio} refreshDevices={refreshDevices} selectDevice={selectDevice}
    selectedDevices={selectedDevices}
    failure={failure} importPending={importPending} join={join}
    pending={pendingAction !== null || importPending} pendingAction={pendingAction}
    attribution={attribution} hasRecordingHistory={snapshot.hasRecordingHistory} prepare={prepare}
    preview={snapshot.preview} run={run} settings={settings} settingsRevision={settingsSnapshot?.revision}
    translate={translate} view={snapshot.view} />;
}
