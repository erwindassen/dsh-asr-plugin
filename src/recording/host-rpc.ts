import type { ModelDownloadControl } from "../assets/model-download-contract.js";
import type { ModelSettingsStatus } from "../assets/model-settings-contract.js";
import type { RecordingPermissionControl } from "./permission-contract.js";
import type { TranscriptExportControl } from "../transcripts/transcript-export-contract.js";
import { normalizeSpeakerName } from "../transcripts/speaker-attribution.js";
import type { AudioDeviceService } from "./audio-devices.js";
import type { MeetingApplication } from "../application/meeting-application.js";
import type { MeetingReferenceCandidate } from "../application/meeting-reference.js";
import type { RecordingControlInput } from "../application/recording-application.js";
import {
  RECORDING_RPC_CHANNEL,
  type MeetingReferenceRpcCandidatesPayload,
  type MeetingReferenceRpcResolvePayload,
  type OkfIngestRpcValue,
  type RecordingRpcControlPayload,
  type RecordingRpcResult,
  type RecordingRpcSegment,
  type StoredMeetingAudioRpc,
  type StoredMeetingAudioRpcPayload,
  type StoredMeetingIngestionRpc,
  type StoredMeetingRpcEntry,
  type StoredMeetingTranscriptRpcValue,
  type StoredMeetingsRpcPayload,
  type StoredMeetingsRpcValue,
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

const DEFAULT_MEETING_LIMIT = 200;
const MAX_MEETING_LIMIT = 500;
const MAX_ERROR_CODE_LENGTH = 120;
const MAX_MESSAGE_LENGTH = 4_096;
const INGESTION_STATES: readonly StoredMeetingIngestionRpc["state"][] = ["idle", "running", "succeeded", "failed"];
const MEETING_STATUSES: readonly StoredMeetingRpcEntry["status"][] = ["completed", "partial"];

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

function audioDeletePayload(payload: unknown): StoredMeetingAudioRpcPayload {
  const value = record(payload);
  if (value === null || !exact(value, ["confirm", "meeting_id"])
    || typeof value.meeting_id !== "string" || !UUID_PATTERN.test(value.meeting_id)
    || typeof value.confirm !== "boolean") inputError();
  // Silence that looks like a confirmation is not a confirmation.
  if (!value.confirm) inputError();
  return { meeting_id: value.meeting_id, confirm: value.confirm };
}

function meetingsPayload(payload: unknown): StoredMeetingsRpcPayload {
  const value = record(payload);
  if (value === null || !exact(value, ["limit"])) inputError();
  if (value.limit === undefined) return {};
  if (typeof value.limit !== "number" || !Number.isSafeInteger(value.limit) || value.limit < 1
    || value.limit > MAX_MEETING_LIMIT) inputError();
  return { limit: value.limit };
}

function meetingsSyncPayload(payload: unknown): StoredMeetingsSyncRpcPayload {
  const value = record(payload);
  if (value === null || !exact(value, ["apply"]) || (value.apply !== undefined && typeof value.apply !== "boolean")) {
    inputError();
  }
  return value.apply === undefined ? {} : { apply: value.apply };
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

/**
 * The host validates what a port returns as strictly as it validates input: a
 * wrong shape must not reach the browser as trusted data.
 */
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

function storedCount(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error("PORT_CONTRACT");
  return value;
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
  meetings?: StoredMeetingsPort,
  audio?: StoredMeetingAudioPort,
  ingestion?: OkfIngestionPort,
): () => Promise<void> {
  return connection.rpc.handle(RECORDING_RPC_CHANNEL, async (endpoint, payload, signal) => {
    try {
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
        if (endpoint === "transcripts/choose-directory") {
          emptyPayload(payload);
          return { ok: true, value: await transcripts.chooseDirectory(signal) };
        }
        if (endpoint === "transcripts/export") {
          const request = transcriptExportPayload(payload);
          const outcome = await transcripts.exportTranscript({
            ...(request.directory === undefined ? {} : { directory: request.directory }),
            destination: request.destination,
            format: request.format,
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
      if (meetings !== undefined) {
        if (endpoint === "meetings/list") {
          const request = meetingsPayload(payload);
          const items = await meetings.list(request.limit ?? DEFAULT_MEETING_LIMIT, signal);
          return { ok: true, value: { items: items.map(storedEntry) } satisfies StoredMeetingsRpcValue };
        }
        if (endpoint === "meetings/transcript") {
          const meetingId = meetingIdPayload(payload);
          const transcript = await meetings.transcript(meetingId, signal);
          return { ok: true, value: storedTranscript(transcript, meetingId) };
        }
        if (endpoint === "meetings/sync") {
          const request = meetingsSyncPayload(payload);
          const synced = await meetings.sync(request.apply === true, signal);
          return {
            ok: true,
            value: { removed: storedCount(synced.removed), kept: storedCount(synced.kept) } satisfies StoredMeetingsSyncRpcValue,
          };
        }
      }
      if (audio !== undefined) {
        if (endpoint === "meetings/audio/reveal") {
          const meetingId = meetingIdPayload(payload);
          // `false` tells the panel to fall back to its own open action.
          return { ok: true, value: await audio.reveal(meetingId, signal) ? meetingId : null };
        }
        if (endpoint === "meetings/audio/delete") {
          const request = audioDeletePayload(payload);
          const deleted = await audio.delete(request.meeting_id, signal);
          return {
            ok: true,
            value: { meeting_id: request.meeting_id, freed_bytes: storedCount(deleted.freedBytes) },
          };
        }
      }
      if (ingestion !== undefined) {
        if (endpoint === "okf/ingest") {
          const request = ingestPayload(payload);
          return { ok: true, value: okfIngestValue(await ingestion.ingest(request.meeting_id, request.force, signal)) };
        }
        if (endpoint === "okf/ingest/status") {
          const meetingId = meetingIdPayload(payload);
          return { ok: true, value: okfIngestValue(await ingestion.status(meetingId, signal)) };
        }
      }
      throw new Error("UNKNOWN_ENDPOINT");
    } catch (error) {
      return failure(error);
    }
  }, { authority: "loopback" });
}
