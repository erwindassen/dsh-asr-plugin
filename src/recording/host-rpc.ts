import type { ModelDownloadControl } from "../assets/model-download-contract.js";
import type { ModelSettingsStatus } from "../assets/model-settings-contract.js";
import type { AppleSpeechInstallResult, AppleSpeechLocaleStatus } from "../apple-speech/locale-contract.js";
import type { RecordingPermissionControl } from "./permission-contract.js";
import type { TranscriptExportControl } from "../transcripts/transcript-export-contract.js";
import { PickerError } from "../transcripts/directory-picker.js";
import { normalizeSpeakerName } from "../transcripts/speaker-attribution.js";
import type { AudioDeviceService } from "./audio-devices.js";
import type { MeetingApplication } from "../application/meeting-application.js";
import type { MeetingReferenceCandidate } from "../application/meeting-reference.js";
import type { StoredMeetingPanelPort } from "../application/stored-meeting-panel.js";
import type { RecordingControlInput } from "../application/recording-application.js";
import {
  RECORDING_RPC_CHANNEL,
  type MeetingReferenceRpcCandidatesPayload,
  type MeetingReferenceRpcResolvePayload,
  type OkfIngestRpcValue,
  type RecordingRpcControlPayload,
  type RecordingImportRpcResult,
  type RecordingRpcResult,
  type RecordingRpcSegment,
  type StoredMeetingAudioRpc,
  type StoredMeetingAudioRpcPayload,
  type StoredMeetingDeleteRpcPayload,
  type StoredMeetingDeleteRpcValue,
  type StoredMeetingIngestionRpc,
  type StoredMeetingTranscriptRpcPayload,
  type StoredMeetingRpcEntry,
  type StoredMeetingTranscriptRpcValue,
  type StoredMeetingsRpcPayload,
  type StoredMeetingsSyncRpcPayload,
  type StoredMeetingsSyncRpcValue,
  type TranscriptExportRpcPayload,
} from "./rpc-contract.js";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

type RecordingRpcHandler = (
  endpoint: string,
  payload: unknown,
  signal: AbortSignal,
) => Promise<RecordingRpcResult>;

export interface RecordingRpcConnection {
  readonly rpc: {
    handle(
      channel: string,
      handler: RecordingRpcHandler,
      options: { readonly authority: "loopback" },
    ): () => Promise<void>;
  };
}

/**
 * Per-meeting speaker attribution storage. Declared structurally so the RPC layer
 * does not depend on the SQLite implementation.
 */
export interface SpeakerNameStore {
  list(meetingId: string): readonly { readonly label: string; readonly name: string }[];
  replace(meetingId: string, names: readonly { readonly label: string; readonly name: string }[]): void;
}

/**
 * One stored meeting as the panel shows it in its list. Declared structurally
 * so the RPC layer does not depend on the storage implementation; the port
 * decides what counts as removable audio and what the browser may know.
 */
export interface StoredMeetingsPort {
  list(limit: number, signal: AbortSignal): Promise<readonly StoredMeetingRpcEntry[]>;
  transcript(meetingId: string, signal: AbortSignal): Promise<StoredMeetingTranscriptRpcValue>;
  /** Count what a reconciliation pass would drop; with `apply`, drop it. */
  sync(apply: boolean, signal: AbortSignal): Promise<StoredMeetingsSyncRpcValue>;
}

export interface StoredMeetingAudioPort {
  /** Ask the desktop shell to open the meeting's audio; null means no shell. */
  reveal(meetingId: string, signal: AbortSignal): Promise<boolean>;
  /** Delete the managed audio; irreversible and the caller confirms first. */
  delete(meetingId: string, signal: AbortSignal): Promise<{ readonly freedBytes: number }>;
}

export interface OkfIngestionPort {
  /** Latest attempt for a meeting, or idle when it was never ingested. */
  status(meetingId: string, signal: AbortSignal): Promise<OkfIngestRpcValue>;
  /** Force skips the "already ingested" shortcut. */
  ingest(meetingId: string, force: boolean, signal: AbortSignal): Promise<OkfIngestRpcValue>;
}

const MAX_ERROR_CODE_LENGTH = 120;
const MAX_MESSAGE_LENGTH = 4_096;
const MEETING_STATUSES: readonly StoredMeetingRpcEntry["status"][] = ["completed", "partial"];

const INGESTION_STATES: readonly StoredMeetingIngestionRpc["state"][] = ["idle", "running", "succeeded", "failed"];

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function exact(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).every((key) => keys.includes(key));
}

function inputError(): never {
  throw new Error("INVALID_INPUT");
}

function emptyPayload(payload: unknown): void {
  const value = record(payload);
  if (value === null || Object.keys(value).length !== 0) inputError();
}

function appleSpeechInstallLocalePayload(payload: unknown): string {
  const value = record(payload);
  if (value === null || Object.keys(value).length !== 1 || typeof value.locale !== "string" ||
    value.locale.length === 0 || value.locale.length > 64) inputError();
  return value.locale;
}

function control(payload: unknown, signal: AbortSignal): RecordingControlInput {
  const value = record(payload);
  if (value === null || !exact(value, ["action", "meeting_id", "title"]) ||
    typeof value.action !== "string") inputError();
  const action = value.action as RecordingRpcControlPayload["action"];
  if (action === "start") {
    if (value.meeting_id !== undefined ||
      (value.title !== undefined && typeof value.title !== "string")) inputError();
    return {
      action,
      signal,
      ...(value.title === undefined ? {} : { title: value.title as string }),
    };
  }
  if (!(["stop", "pause", "resume", "mic_on", "mic_off", "system_on", "system_off"] as const)
    .includes(action) ||
    typeof value.meeting_id !== "string" || value.title !== undefined) inputError();
  return { action, meetingId: value.meeting_id, signal };
}

const MAX_SPEAKER_ENTRIES = 64;
const MAX_SPEAKER_LABEL_LENGTH = 120;
const MAX_SPEAKER_NAME_INPUT_LENGTH = 200;

/** Wire shape of a label-to-name map; canonicality is judged by the export control. */
function speakerNameMap(value: unknown): Readonly<Record<string, string>> {
  const map = record(value);
  if (map === null || Object.keys(map).length > MAX_SPEAKER_ENTRIES) inputError();
  for (const [label, name] of Object.entries(map)) {
    if (label === "" || label.length > MAX_SPEAKER_LABEL_LENGTH) inputError();
    if (typeof name !== "string" || name.length > MAX_SPEAKER_NAME_INPUT_LENGTH) inputError();
  }
  return map as Readonly<Record<string, string>>;
}

function speakerNamesPayload(payload: unknown): { readonly meeting_id: string } {
  const value = record(payload);
  if (value === null || !exact(value, ["meeting_id"])
    || typeof value.meeting_id !== "string" || !UUID_PATTERN.test(value.meeting_id)) inputError();
  return { meeting_id: value.meeting_id };
}

function saveSpeakerNamesPayload(payload: unknown): { readonly meeting_id: string; readonly speaker_names: Readonly<Record<string, string>> } {
  const value = record(payload);
  if (value === null || !exact(value, ["meeting_id", "speaker_names"])
    || typeof value.meeting_id !== "string" || !UUID_PATTERN.test(value.meeting_id)
    || !Object.hasOwn(value, "speaker_names")) inputError();
  return { meeting_id: value.meeting_id, speaker_names: speakerNameMap(value.speaker_names) };
}

/** Stored rows as a wire map, dropping names that are not canonical any more. */
function speakerNamesValue(store: SpeakerNameStore, meetingId: string): Readonly<Record<string, string>> {
  const names: Record<string, string> = {};
  for (const entry of store.list(meetingId)) {
    const name = normalizeSpeakerName(entry.name);
    if (name !== "") names[entry.label] = name;
  }
  return names;
}

function transcriptExportPayload(payload: unknown): TranscriptExportRpcPayload {
  const value = record(payload);
  if (value === null || !exact(value,
    ["destination", "directory", "format", "include_speakers", "include_timestamps", "meeting_id", "speaker_names"])
    || (value.directory !== undefined && (typeof value.directory !== "string"
      || !value.directory.startsWith("/") || value.directory.length > 4_096))
    || (value.destination !== "default" && value.destination !== "choose")
    || !(["md", "txt", "srt", "vtt"] as const).includes(value.format as TranscriptExportRpcPayload["format"])
    || typeof value.include_speakers !== "boolean" || typeof value.include_timestamps !== "boolean"
    || typeof value.meeting_id !== "string" || !UUID_PATTERN.test(value.meeting_id)) inputError();
  if (Object.hasOwn(value, "speaker_names") && value.speaker_names !== undefined) {
    speakerNameMap(value.speaker_names);
  }
  return value as unknown as TranscriptExportRpcPayload;
}

function meetingIdPayload(payload: unknown): string {
  const value = record(payload);
  if (value === null || !exact(value, ["meeting_id"])
    || typeof value.meeting_id !== "string" || !UUID_PATTERN.test(value.meeting_id)) inputError();
  return value.meeting_id;
}




function ingestPayload(payload: unknown): { readonly meeting_id: string; readonly force: boolean } {
  const value = record(payload);
  if (value === null || !exact(value, ["force", "meeting_id"])
    || typeof value.meeting_id !== "string" || !UUID_PATTERN.test(value.meeting_id)
    || (value.force !== undefined && typeof value.force !== "boolean")) inputError();
  return { meeting_id: value.meeting_id, force: value.force === true };
}

function nonnegativeOrNull(value: number | null): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function errorCodeOrNull(value: string | null | undefined): string | null {
  return typeof value === "string" && value !== "" && value.length <= MAX_ERROR_CODE_LENGTH ? value : null;
}








function okfIngestValue(value: OkfIngestRpcValue): OkfIngestRpcValue {
  if (!INGESTION_STATES.includes(value.state)
    || (value.job_id !== null && (typeof value.job_id !== "string" || value.job_id.length > 200))
    || (value.transcript_version !== null && (!Number.isSafeInteger(value.transcript_version) || value.transcript_version < 0))
    || (value.message !== null && typeof value.message !== "string")) throw new Error("PORT_CONTRACT");
  return {
    job_id: value.job_id,
    state: value.state,
    transcript_version: value.transcript_version,
    error_code: errorCodeOrNull(value.error_code),
    message: value.message === null ? null : value.message.slice(0, MAX_MESSAGE_LENGTH),
    started_at_ms: nonnegativeOrNull(value.started_at_ms),
  };
}

function failure(error: unknown): RecordingRpcResult {
  const code = typeof error === "object" && error !== null && "code" in error &&
    typeof error.code === "string" ? error.code : "ENGINE_FAILURE";
  return { ok: false, error: { code: "internal", message: code, details: {} } };
}

/**
 * A dialog that never opened is not an import failure: the picker kinds are
 * translated into stable codes so the panel can say what went wrong instead of
 * reporting the internal picker class name.
 */
function pickerFailure(error: unknown): unknown {
  if (!(error instanceof PickerError)) return error;
  return Object.assign(new Error(error.message), {
    code: error.kind === "cancelled" ? "CANCELLED_BY_USER" : "IMPORT_PICKER_FAILED",
  });
}

/** Absolute path under the same bounds the Agent's import tool enforces. */
function pickedAudioPath(path: string): string {
  if (path.length < 1 || path.length > 4_096 || !path.startsWith("/")) inputError();
  return path;
}

/** The stored-meeting panel and its bundle sync, kept out of the positional list. */
export interface StoredMeetingRpcPorts {
  readonly panel: StoredMeetingPanelPort;
  /** Remove one meeting with its transcript and audio; the OKF bundle stays. */
  readonly remove: {
    remove(input: { readonly meeting_id: string }, signal?: AbortSignal): Promise<StoredMeetingDeleteRpcValue>;
  };
  readonly sync: {
    sync(input: { readonly apply?: boolean }, signal?: AbortSignal): Promise<StoredMeetingsSyncRpcValue>;
  };
}

function storedAudio(value: StoredMeetingAudioRpc): StoredMeetingAudioRpc {
  if (typeof value.present !== "boolean" || typeof value.removable !== "boolean"
    || typeof value.size_bytes !== "number" || !Number.isSafeInteger(value.size_bytes) || value.size_bytes < 0) {
    throw new Error("PORT_CONTRACT");
  }
  // Audio that is gone has no size, and audio that is gone cannot be deleted.
  return { present: value.present, removable: value.removable && value.present, size_bytes: value.present ? value.size_bytes : 0 };
}

function storedIngestion(value: StoredMeetingIngestionRpc): StoredMeetingIngestionRpc {
  if (!INGESTION_STATES.includes(value.state)) throw new Error("PORT_CONTRACT");
  const transcriptVersion = value.transcript_version;
  if (transcriptVersion !== null && (!Number.isSafeInteger(transcriptVersion) || transcriptVersion < 0)) {
    throw new Error("PORT_CONTRACT");
  }
  return {
    state: value.state,
    transcript_version: transcriptVersion,
    error_code: errorCodeOrNull(value.error_code),
    started_at_ms: nonnegativeOrNull(value.started_at_ms),
    finished_at_ms: nonnegativeOrNull(value.finished_at_ms),
  };
}

function storedEntry(value: StoredMeetingRpcEntry): StoredMeetingRpcEntry {
  if (typeof value.meeting_id !== "string" || !UUID_PATTERN.test(value.meeting_id)
    || typeof value.title !== "string" || value.title.length > 500
    || (value.started_at !== null && !isTimestamp(value.started_at))
    || !MEETING_STATUSES.includes(value.status)
    || typeof value.transcribing !== "boolean" || typeof value.recording !== "boolean"
    || typeof value.transcript_version !== "number" || !Number.isSafeInteger(value.transcript_version)
    || value.transcript_version < 0
    || (value.ingested_transcript_version !== null
      && (!Number.isSafeInteger(value.ingested_transcript_version) || value.ingested_transcript_version < 0))) {
    throw new Error("PORT_CONTRACT");
  }
  const duration = value.duration_ms;
  if (duration !== null && (!Number.isSafeInteger(duration) || duration < 0)) throw new Error("PORT_CONTRACT");
  return {
    meeting_id: value.meeting_id,
    title: value.title,
    started_at: value.started_at,
    duration_ms: duration,
    transcript_version: value.transcript_version,
    status: value.status,
    ingested_transcript_version: value.ingested_transcript_version,
    transcribing: value.transcribing,
    recording: value.recording,
    audio: storedAudio(value.audio),
    ingestion: storedIngestion(value.ingestion),
  };
}

function isTimestamp(value: string): boolean {
  if (value.length > 40) return false;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && new Date(parsed).toISOString() === value;
}

function storedSegment(value: RecordingRpcSegment): RecordingRpcSegment {
  if (!Number.isSafeInteger(value.seq) || value.seq < 0
    || !Number.isSafeInteger(value.startMs) || value.startMs < 0
    || !Number.isSafeInteger(value.endMs) || value.endMs < value.startMs
    || (value.speakerLabel !== null && (typeof value.speakerLabel !== "string" || value.speakerLabel.length > MAX_MESSAGE_LENGTH))
    || typeof value.text !== "string") throw new Error("PORT_CONTRACT");
  return { seq: value.seq, startMs: value.startMs, endMs: value.endMs, speakerLabel: value.speakerLabel, text: value.text };
}

function storedTranscript(value: StoredMeetingTranscriptRpcValue, meetingId: string): StoredMeetingTranscriptRpcValue {
  if (value.meeting_id !== meetingId) throw new Error("PORT_CONTRACT");
  const entry = storedEntry({
    meeting_id: value.meeting_id,
    title: value.title,
    started_at: value.started_at,
    duration_ms: value.duration_ms,
    transcript_version: value.transcript_version,
    // List-only flags carry no meaning on a detail read; the port omits them.
    status: value.transcript_version > 0 ? "completed" : "partial",
    ingested_transcript_version: null,
    transcribing: false,
    recording: false,
    audio: value.audio,
    ingestion: value.ingestion,
  });
  if (!Array.isArray(value.segments)) throw new Error("PORT_CONTRACT");
  const segments = value.segments.map(storedSegment);
  return {
    meeting_id: value.meeting_id,
    title: entry.title,
    transcript_version: entry.transcript_version,
    duration_ms: entry.duration_ms,
    started_at: entry.started_at,
    audio: entry.audio,
    ingestion: entry.ingestion,
    segments,
  };
}


function storedMeetingsPayload(payload: unknown): StoredMeetingsRpcPayload {
  const value = record(payload);
  if (value === null || !exact(value, ["limit"])) inputError();
  if (value.limit !== undefined
    && (typeof value.limit !== "number" || !Number.isSafeInteger(value.limit) || value.limit < 1
      || value.limit > 100)) inputError();
  return value.limit === undefined ? {} : { limit: value.limit };
}

function storedMeetingTranscriptPayload(payload: unknown): StoredMeetingTranscriptRpcPayload {
  const value = record(payload);
  if (value === null || !exact(value, ["meeting_id"])
    || typeof value.meeting_id !== "string" || !UUID_PATTERN.test(value.meeting_id)) inputError();
  return { meeting_id: value.meeting_id };
}

/**
 * The delete payload: a meeting id, and nothing else.
 *
 * Deleting needs no confirmation flag here because the panel asks first and
 * there is only one button that reaches this — unlike freeing audio, which can
 * be reached from a stale selection.
 */
function storedMeetingDeletePayload(payload: unknown): StoredMeetingDeleteRpcPayload {
  const value = record(payload);
  if (value === null || !exact(value, ["confirm", "meeting_id"])
    || typeof value.meeting_id !== "string" || !UUID_PATTERN.test(value.meeting_id)) inputError();
  return { meeting_id: value.meeting_id };
}

function storedMeetingsSyncPayload(payload: unknown): StoredMeetingsSyncRpcPayload {
  const value = record(payload);
  if (value === null || !exact(value, ["apply"])) inputError();
  if (value.apply !== undefined && typeof value.apply !== "boolean") inputError();
  return value.apply === undefined ? {} : { apply: value.apply };
}

function storedMeetingAudioPayload(payload: unknown): StoredMeetingAudioRpcPayload {
  const value = record(payload);
  if (value === null || !exact(value, ["meeting_id", "confirm"])
    || typeof value.meeting_id !== "string" || !UUID_PATTERN.test(value.meeting_id)
    || (value.confirm !== undefined && typeof value.confirm !== "boolean")) inputError();
  return {
    meeting_id: value.meeting_id,
    ...(value.confirm === undefined ? {} : { confirm: value.confirm }),
  };
}

function referenceCandidatesPayload(payload: unknown): MeetingReferenceRpcCandidatesPayload {
  const value = record(payload);
  if (value === null || !exact(value, ["session_id", "locale", "query"])
    || typeof value.session_id !== "string" || value.session_id.length < 1
    || value.session_id.length > 500 || typeof value.locale !== "string"
    || (value.query !== undefined && typeof value.query !== "string")) inputError();
  return {
    session_id: value.session_id,
    locale: value.locale,
    ...(value.query === undefined ? {} : { query: value.query as string }),
  };
}

function referenceResolvePayload(payload: unknown): MeetingReferenceRpcResolvePayload {
  const value = record(payload);
  if (value === null || !exact(value, ["locale", "meeting_id"])
    || typeof value.locale !== "string"
    || typeof value.meeting_id !== "string" || !UUID_PATTERN.test(value.meeting_id)) inputError();
  return { locale: value.locale, meeting_id: value.meeting_id };
}

function referenceValue(candidate: MeetingReferenceCandidate) {
  const timestamp = (value: number | null) => value === null ? null : new Date(value).toISOString();
  return {
    meeting_id: candidate.meetingId,
    label: candidate.label,
    origin: candidate.origin,
    phase: candidate.phase,
    started_at: timestamp(candidate.startedAtMs),
    created_at: timestamp(candidate.createdAtMs)!,
    recording_elapsed_ms: candidate.recordingElapsedMs,
    duration_ms: candidate.durationMs,
  };
}

export function registerRecordingHostRpc(
  connection: RecordingRpcConnection,
  application: MeetingApplication,
  modelStatus?: (signal: AbortSignal) => Promise<ModelSettingsStatus>,
  downloads?: ModelDownloadControl,
  permissions?: RecordingPermissionControl,
  prepareModels?: (signal: AbortSignal) => Promise<void>,
  transcripts?: TranscriptExportControl,
  devices?: AudioDeviceService,
  chooseOkfDirectory?: (signal?: AbortSignal) => Promise<string | null>,
  speakerNames?: SpeakerNameStore,
  stored?: StoredMeetingRpcPorts,
  chooseAudioFile?: (signal?: AbortSignal) => Promise<string | null>,
  appleLocales?: {
    status(signal: AbortSignal): Promise<AppleSpeechLocaleStatus>;
    install(locale: string, options: { signal: AbortSignal }): Promise<AppleSpeechInstallResult>;
  },
): () => Promise<void> {
  return connection.rpc.handle(RECORDING_RPC_CHANNEL, async (endpoint, payload, signal) => {
    try {
      if (endpoint === "apple-speech/locales") {
        emptyPayload(payload);
        if (appleLocales === undefined) throw new Error("UNKNOWN_ENDPOINT");
        return { ok: true, value: await appleLocales.status(signal) };
      }
      if (endpoint === "apple-speech/install") {
        const locale = appleSpeechInstallLocalePayload(payload);
        if (appleLocales === undefined) throw new Error("UNKNOWN_ENDPOINT");
        return { ok: true, value: await appleLocales.install(locale, { signal }) };
      }
      if (endpoint === "meetings/import") {
        emptyPayload(payload);
        // No dialog capability means this host cannot import from the panel;
        // that is a missing endpoint, not a crash.
        if (chooseAudioFile === undefined) throw new Error("UNKNOWN_ENDPOINT");
        let path: string | null;
        try {
          path = await (signal.aborted ? Promise.resolve(null) : chooseAudioFile(signal));
        } catch (error) {
          throw pickerFailure(error);
        }
        if (path === null) {
          const cancelled: RecordingImportRpcResult = {
            outcome: "cancelled",
            meetingId: null,
            jobId: null,
            status: null,
          };
          return { ok: true, value: cancelled };
        }
        // The signal travels on: a client that gives up cancels the run, and a
        // run that cannot start releases its verified audio instead of leaking it.
        const started = await application.startImport({ path: pickedAudioPath(path), signal });
        const imported: RecordingImportRpcResult = {
          outcome: "imported",
          meetingId: started.meetingId,
          jobId: started.jobId,
          status: started.status,
        };
        return { ok: true, value: imported };
      }
      if (endpoint === "okf/choose-directory" && chooseOkfDirectory !== undefined) {
        emptyPayload(payload);
        return { ok: true, value: await chooseOkfDirectory(signal) };
      }
      if (endpoint === "models/prepare" && prepareModels !== undefined) {
        emptyPayload(payload);
        await prepareModels(signal);
        return { ok: true, value: null };
      }
      if (endpoint.startsWith("permissions/") && permissions !== undefined) {
        if (endpoint === "permissions/open-settings") {
          const value = record(payload);
          if (value === null || !exact(value, ["track"]) ||
              (value.track !== "microphone" && value.track !== "system")) inputError();
          await permissions.openSettings(value.track, signal);
          return { ok: true, value: null };
        }
        emptyPayload(payload);
        if (endpoint === "permissions/status") return { ok: true, value: await permissions.read(signal) };
        if (endpoint === "permissions/test") {
          const phase = application.getRecordingState()?.phase;
          if (phase !== undefined &&
              ["starting", "recording", "paused", "finalizing"].includes(phase)) {
            throw Object.assign(new Error("Recording is active"), {code:"ENGINE_BUSY"});
          }
          return { ok: true, value: await permissions.test(signal) };
        }
      }
      if (endpoint.startsWith("models/download/") && downloads !== undefined) {
        if (endpoint === "models/download/start") {
          const value = record(payload);
          if (value === null || !exact(value, ["pack"]) ||
            (value.pack !== "base" && value.pack !== "parakeet" &&
            value.pack !== "punctuation")) inputError();
          return { ok: true, value: await downloads.start(value.pack) };
        }
        emptyPayload(payload);
        if (endpoint === "models/download/status") return { ok: true, value: downloads.status() };
        if (endpoint === "models/download/cancel") return { ok: true, value: await downloads.cancel() };
      }
      if (endpoint === "models/status" && modelStatus !== undefined) {
        emptyPayload(payload);
        return { ok: true, value: await modelStatus(signal) };
      }
      if (endpoint === "devices/list" && devices !== undefined) {
        emptyPayload(payload);
        const inventory = await devices.list(signal);
        return {
          ok: true,
          value: {
            default_input_uid: inventory.defaultInputUID,
            default_output_uid: inventory.defaultOutputUID,
            devices: inventory.devices.map((device) => ({
              uid: device.uid,
              name: device.name,
              input_channels: device.inputChannels,
              output_channels: device.outputChannels,
              default_input: device.defaultInput,
              default_output: device.defaultOutput,
            })),
          },
        };
      }
      if (endpoint === "state") {
        emptyPayload(payload);
        return {
          ok: true,
          value: {
            recording: application.getRecordingState(),
            preview: application.getRecordingPreview(),
            hasRecordingHistory: application.hasRecordingHistory(),
          },
        };
      }
      if (endpoint === "control") {
        return { ok: true, value: await application.controlRecording(control(payload, signal)) };
      }
      if (speakerNames !== undefined && (endpoint === "transcripts/speaker-names"
        || endpoint === "transcripts/save-speaker-names")) {
        if (endpoint === "transcripts/speaker-names") {
          const request = speakerNamesPayload(payload);
          return { ok: true, value: { speaker_names: speakerNamesValue(speakerNames, request.meeting_id) } };
        }
        const request = saveSpeakerNamesPayload(payload);
        speakerNames.replace(request.meeting_id, Object.entries(request.speaker_names)
          .map(([label, name]) => ({ meetingId: request.meeting_id, label, name })));
        return { ok: true, value: { speaker_names: speakerNamesValue(speakerNames, request.meeting_id) } };
      }
      if (endpoint.startsWith("transcripts/") && transcripts !== undefined) {
        if (endpoint === "transcripts/export") {
          const request = transcriptExportPayload(payload);
          // The frozen payload still offers a destination, a folder and four
          // formats; the host has exactly one action now — a Markdown file the
          // user names in the native save dialog — so the extras are accepted
          // and ignored rather than rejected.
          const outcome = await transcripts.exportTranscript({
            includeSpeakers: request.include_speakers,
            includeTimestamps: request.include_timestamps,
            meetingId: request.meeting_id,
            ...(request.speaker_names === undefined ? {} : { speakerNames: request.speaker_names }),
          }, signal);
          return {
            ok: true,
            value: {
              bytes: outcome.bytes,
              format: outcome.format,
              meeting_id: outcome.meetingId,
              output_path: outcome.outputPath,
              segment_count: outcome.segmentCount,
              transcript_version: outcome.transcriptVersion,
            },
          };
        }
      }
      if (stored !== undefined && endpoint === "meetings/delete") {
        const request = storedMeetingDeletePayload(payload);
        const removed = await stored.remove.remove({ meeting_id: request.meeting_id }, signal);
        if (removed.meeting_id !== request.meeting_id
          || !Number.isSafeInteger(removed.freed_bytes) || removed.freed_bytes < 0) {
          throw new Error("PORT_CONTRACT");
        }
        return { ok: true, value: { freed_bytes: removed.freed_bytes, meeting_id: removed.meeting_id } };
      }
      if (endpoint === "meetings/audio/delete") {
        const request = storedMeetingAudioPayload(payload);
        // The application refuses without `confirm: true`, so a stale client or
        // a mistyped payload can never free audio by accident.
        const result = await application.deleteMeetingAudio({
          meetingId: request.meeting_id,
          confirm: request.confirm === true,
        });
        return {
          ok: true,
          value: { freed_bytes: result.freedBytes, meeting_id: result.meetingId },
        };
      }
      if (endpoint === "references/candidates") {
        const request = referenceCandidatesPayload(payload);
        return {
          ok: true,
          value: application.getMeetingReferenceCandidates({
            locale: request.locale,
            ...(request.query === undefined ? {} : { query: request.query }),
          }).map(referenceValue),
        };
      }
      if (endpoint === "references/resolve") {
        const request = referenceResolvePayload(payload);
        return {
          ok: true,
          value: referenceValue(application.resolveMeetingReference({
            locale: request.locale,
            meetingId: request.meeting_id,
          })),
        };
      }
      if (stored !== undefined) {
        if (endpoint === "meetings/list") {
          const request = storedMeetingsPayload(payload);
          const listed = await stored.panel.listMeetings(request, signal);
          return { ok: true, value: { items: listed.items.map(storedEntry) } };
        }
        if (endpoint === "meetings/transcript") {
          const request = storedMeetingTranscriptPayload(payload);
          const transcript = await stored.panel.meetingTranscript({ meetingId: request.meeting_id }, signal);
          // A port that answers about another meeting is a contract breach; the
          // browser must never receive a transcript under the wrong id.
          if (transcript.meeting_id !== request.meeting_id) throw new Error("PORT_CONTRACT");
          return { ok: true, value: storedTranscript(transcript, request.meeting_id) };
        }
        if (endpoint === "meetings/sync") {
          const request = storedMeetingsSyncPayload(payload);
          const synced = await stored.sync.sync(request, signal);
          if ([synced.removed, synced.kept].some(count => !Number.isSafeInteger(count) || count < 0)) {
            throw new Error("PORT_CONTRACT");
          }
          return { ok: true, value: { removed: synced.removed, kept: synced.kept } };
        }
        if (endpoint === "okf/ingest") {
          const request = ingestPayload(payload);
          return { ok: true, value: okfIngestValue(await stored.panel.ingest(request.meeting_id, request.force, signal)) };
        }
        if (endpoint === "okf/ingest/status") {
          const meetingId = meetingIdPayload(payload);
          return { ok: true, value: okfIngestValue(await stored.panel.ingestionStatus(meetingId, signal)) };
        }
      }
      throw new Error("UNKNOWN_ENDPOINT");
    } catch (error) {
      return failure(error);
    }
  }, { authority: "loopback" });
}
