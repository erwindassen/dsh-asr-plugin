import {
  EVENT_CHANNEL_OPEN_MS,
  EVENT_CHANNEL_POLL_MS,
  EVENT_CHANNEL_RETRY_MS,
  parseEventFrame,
  type RecordingEventSource,
  type RecordingEventSubscription,
} from "./recording-events.js";
import { callRecordingRpc } from "./recording-rpc-transport.js";
import type { ClientConnectionRpc } from "@deepseek-ai/dsh-client-connection/client";

import {
  type AudioDeviceInventoryRpc,
  type AudioDeviceRpcEntry,
  type MeetingReferenceRpcCandidate,
  type MeetingReferenceRpcCandidatesPayload,
  type MeetingReferenceRpcPhase,
  type MeetingReferenceRpcResolvePayload,
  type OkfIngestRpcPayload,
  type OkfIngestRpcValue,
  type RecordingEventRpc,
  type RecordingRpcControlPayload,
  type RecordingRpcPhase,
  type RecordingRpcSegment,
  type RecordingRpcStateValue,
  type RecordingRpcTrack,
  type RecordingRpcView,
  type SaveSpeakerNamesRpcPayload,
  type SpeakerNamesRpcPayload,
  type SpeakerNamesRpcValue,
  type StoredMeetingAudioRpc,
  type StoredMeetingAudioRpcPayload,
  type StoredMeetingDeleteRpcValue,
  type StoredMeetingAudioDeletedRpcValue,
  type StoredMeetingIngestionRpc,
  type StoredMeetingRpcEntry,
  type StoredMeetingTranscriptRpcPayload,
  type StoredMeetingTranscriptRpcValue,
  type StoredMeetingsRpcPayload,
  type StoredMeetingsRpcValue,
  type StoredMeetingsSyncRpcPayload,
  type StoredMeetingsSyncRpcValue,
  type TranscriptExportRpcPayload,
  type TranscriptExportRpcValue,
} from "../recording/rpc-contract.js";

function speakerNameMap(value: unknown): Readonly<Record<string, string>> {
  const names: Record<string, string> = {};
  for (const [label, name] of Object.entries(record(value))) {
    if (label === "" || typeof name !== "string" || name === "") throw new Error("INVALID_RESPONSE");
    names[label] = name;
  }
  return names;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("INVALID_RESPONSE");
  return value as Record<string, unknown>;
}

function exact(value: Record<string, unknown>, keys: readonly string[]): void {
  if (Object.keys(value).length !== keys.length || keys.some((key) => !Object.hasOwn(value, key))) {
    throw new Error("INVALID_RESPONSE");
  }
}

function nullableString(value: unknown): string | null {
  if (value === null || typeof value === "string") return value;
  throw new Error("INVALID_RESPONSE");
}

function nonnegativeInteger(value: unknown): number {
  if (Number.isSafeInteger(value) && Number(value) >= 0) return Number(value);
  throw new Error("INVALID_RESPONSE");
}

function nullableNonnegativeInteger(value: unknown): number | null {
  return value === null ? null : nonnegativeInteger(value);
}

function timestamp(value: unknown): string {
  if (typeof value !== "string" || new Date(value).toISOString() !== value) {
    throw new Error("INVALID_RESPONSE");
  }
  return value;
}

function nullableTimestamp(value: unknown): string | null {
  return value === null ? null : timestamp(value);
}

function phase(value: unknown): RecordingRpcPhase {
  const phases: readonly RecordingRpcPhase[] = [
    "starting", "recording", "paused", "finalizing", "completed", "empty", "partial", "failed", "cancelled",
  ];
  if (phases.includes(value as RecordingRpcPhase)) return value as RecordingRpcPhase;
  throw new Error("INVALID_RESPONSE");
}

function referencePhase(value: unknown): MeetingReferenceRpcPhase {
  return value === "processing" ? value : phase(value);
}

function resultStatus(value: unknown): RecordingRpcView["resultStatus"] {
  if (value === null || value === "completed" || value === "empty" || value === "partial") return value;
  throw new Error("INVALID_RESPONSE");
}

function track(value: unknown): RecordingRpcTrack {
  const item = record(value);
  exact(item, ["errorCode", "requested", "state"]);
  if (typeof item.requested !== "boolean" ||
    (item.state !== "off" && item.state !== "on" && item.state !== "failed")) {
    throw new Error("INVALID_RESPONSE");
  }
  return { errorCode: nullableString(item.errorCode), requested: item.requested, state: item.state };
}

export function parseRecordingRpcView(value: unknown): RecordingRpcView {
  const item = record(value);
  exact(item, [
    "meetingId", "jobId", "phase", "mic", "system", "draftRevision", "draftStale", "latestAudioAtMs",
    "latestDraftAtMs", "recordingStartedAtMs", "recordingEndedAtMs", "recordingElapsedMs",
    "pausedMs", "durationMs", "transcriptVersion", "resultStatus", "finalizationMs", "errorCode",
  ]);
  if (typeof item.meetingId !== "string" || !UUID_PATTERN.test(item.meetingId)
    || typeof item.jobId !== "string" ||
    typeof item.draftStale !== "boolean") {
    throw new Error("INVALID_RESPONSE");
  }
  const recordingStartedAtMs = nullableNonnegativeInteger(item.recordingStartedAtMs);
  const recordingEndedAtMs = nullableNonnegativeInteger(item.recordingEndedAtMs);
  const recordingElapsedMs = nullableNonnegativeInteger(item.recordingElapsedMs);
  if ((recordingStartedAtMs === null && recordingElapsedMs !== null)
    || (recordingEndedAtMs !== null && (recordingStartedAtMs === null
    || recordingEndedAtMs < recordingStartedAtMs
    || recordingElapsedMs !== recordingEndedAtMs - recordingStartedAtMs))) {
    throw new Error("INVALID_RESPONSE");
  }
  return {
    meetingId: item.meetingId,
    jobId: item.jobId,
    phase: phase(item.phase),
    mic: track(item.mic),
    system: track(item.system),
    draftRevision: nonnegativeInteger(item.draftRevision),
    draftStale: item.draftStale,
    latestAudioAtMs: nullableNonnegativeInteger(item.latestAudioAtMs),
    latestDraftAtMs: nullableNonnegativeInteger(item.latestDraftAtMs),
    recordingStartedAtMs,
    recordingEndedAtMs,
    recordingElapsedMs,
    pausedMs: nonnegativeInteger(item.pausedMs),
    durationMs: nullableNonnegativeInteger(item.durationMs),
    transcriptVersion: nullableNonnegativeInteger(item.transcriptVersion),
    resultStatus: resultStatus(item.resultStatus),
    finalizationMs: nullableNonnegativeInteger(item.finalizationMs),
    errorCode: nullableString(item.errorCode),
  };
}

function segment(value: unknown): RecordingRpcSegment {
  const item = record(value);
  exact(item, ["seq", "startMs", "endMs", "speakerLabel", "text"]);
  if (typeof item.text !== "string") {
    throw new Error("INVALID_RESPONSE");
  }
  const seq = nonnegativeInteger(item.seq);
  const startMs = nonnegativeInteger(item.startMs);
  const endMs = nonnegativeInteger(item.endMs);
  if (endMs < startMs) throw new Error("INVALID_RESPONSE");
  return {
    seq,
    startMs,
    endMs,
    speakerLabel: nullableString(item.speakerLabel),
    text: item.text,
  };
}

function parseState(value: unknown): RecordingRpcStateValue {
  const item = record(value);
  exact(item, ["recording", "preview", "hasRecordingHistory"]);
  if (typeof item.hasRecordingHistory !== "boolean") throw new Error("INVALID_RESPONSE");
  if (!Array.isArray(item.preview)) throw new Error("INVALID_RESPONSE");
  return {
    recording: item.recording === null ? null : parseRecordingRpcView(item.recording),
    hasRecordingHistory: item.hasRecordingHistory,
    preview: item.preview.map(segment),
  };
}

function referenceCandidate(value: unknown): MeetingReferenceRpcCandidate {
  const item = record(value);
  exact(item, [
    "meeting_id", "label", "origin", "phase", "started_at", "created_at",
    "recording_elapsed_ms", "duration_ms",
  ]);
  if (typeof item.meeting_id !== "string" || !UUID_PATTERN.test(item.meeting_id)
    || typeof item.label !== "string" || item.label.length < 1 || item.label.length > 255
    || (item.origin !== "import" && item.origin !== "recording")) {
    throw new Error("INVALID_RESPONSE");
  }
  return {
    meeting_id: item.meeting_id,
    label: item.label,
    origin: item.origin,
    phase: referencePhase(item.phase),
    started_at: nullableTimestamp(item.started_at),
    created_at: timestamp(item.created_at),
    recording_elapsed_ms: nullableNonnegativeInteger(item.recording_elapsed_ms),
    duration_ms: nullableNonnegativeInteger(item.duration_ms),
  };
}

function referenceCandidates(value: unknown): readonly MeetingReferenceRpcCandidate[] {
  if (!Array.isArray(value) || value.length > 20) throw new Error("INVALID_RESPONSE");
  return value.map(referenceCandidate);
}

function transcriptExportValue(value: unknown): TranscriptExportRpcValue {
  const item = record(value);
  exact(item, ["bytes", "format", "meeting_id", "output_path", "segment_count", "transcript_version"]);
  if (typeof item.meeting_id !== "string" || !UUID_PATTERN.test(item.meeting_id)
    || typeof item.output_path !== "string" || !item.output_path.startsWith("/")
    || (item.format !== "md" && item.format !== "txt" && item.format !== "srt" && item.format !== "vtt")) {
    throw new Error("INVALID_RESPONSE");
  }
  return {
    bytes: nonnegativeInteger(item.bytes),
    format: item.format,
    meeting_id: item.meeting_id,
    output_path: item.output_path,
    segment_count: nonnegativeInteger(item.segment_count),
    transcript_version: nonnegativeInteger(item.transcript_version),
  };
}

function audioDevice(value: unknown): AudioDeviceRpcEntry {
  const item = record(value);
  exact(item, ["uid", "name", "input_channels", "output_channels", "default_input", "default_output"]);
  if (typeof item.uid !== "string" || item.uid.length === 0
    || typeof item.name !== "string" || item.name.length === 0
    || typeof item.default_input !== "boolean" || typeof item.default_output !== "boolean") {
    throw new Error("INVALID_RESPONSE");
  }
  return {
    uid: item.uid,
    name: item.name,
    input_channels: nonnegativeInteger(item.input_channels),
    output_channels: nonnegativeInteger(item.output_channels),
    default_input: item.default_input,
    default_output: item.default_output,
  };
}

function audioDeviceInventory(value: unknown): AudioDeviceInventoryRpc {
  const item = record(value);
  exact(item, ["default_input_uid", "default_output_uid", "devices"]);
  if (!Array.isArray(item.devices)) throw new Error("INVALID_RESPONSE");
  return {
    default_input_uid: nullableString(item.default_input_uid),
    default_output_uid: nullableString(item.default_output_uid),
    devices: item.devices.map(audioDevice),
  };
}

function storedAudio(value: unknown): StoredMeetingAudioRpc {
  const item = record(value);
  exact(item, ["present", "size_bytes", "removable"]);
  if (typeof item.present !== "boolean" || typeof item.removable !== "boolean") throw new Error("INVALID_RESPONSE");
  return {
    present: item.present,
    size_bytes: nonnegativeInteger(item.size_bytes),
    // Audio that is gone can never be removable, whatever the host claims.
    removable: item.removable && item.present,
  };
}

const INGESTION_STATES: readonly StoredMeetingIngestionRpc["state"][] = ["idle", "running", "succeeded", "failed"];

function ingestionState(value: unknown): StoredMeetingIngestionRpc["state"] {
  if (typeof value !== "string" || !(INGESTION_STATES as readonly string[]).includes(value)) {
    throw new Error("INVALID_RESPONSE");
  }
  return value as StoredMeetingIngestionRpc["state"];
}

function storedIngestion(value: unknown): StoredMeetingIngestionRpc {
  const item = record(value);
  exact(item, ["state", "transcript_version", "error_code", "started_at_ms", "finished_at_ms"]);
  const startedAtMs = nullableNonnegativeInteger(item.started_at_ms);
  const finishedAtMs = nullableNonnegativeInteger(item.finished_at_ms);
  if (startedAtMs !== null && finishedAtMs !== null && finishedAtMs < startedAtMs) {
    throw new Error("INVALID_RESPONSE");
  }
  return {
    state: ingestionState(item.state),
    transcript_version: nullableNonnegativeInteger(item.transcript_version),
    error_code: nullableString(item.error_code),
    started_at_ms: startedAtMs,
    finished_at_ms: finishedAtMs,
  };
}

function okfIngestValue(value: unknown): OkfIngestRpcValue {
  const item = record(value);
  exact(item, ["job_id", "state", "transcript_version", "error_code", "message", "started_at_ms"]);
  if (item.job_id !== null && (typeof item.job_id !== "string" || item.job_id === "")) {
    throw new Error("INVALID_RESPONSE");
  }
  return {
    job_id: item.job_id,
    state: ingestionState(item.state),
    transcript_version: nullableNonnegativeInteger(item.transcript_version),
    error_code: nullableString(item.error_code),
    message: nullableString(item.message),
    started_at_ms: nullableNonnegativeInteger(item.started_at_ms),
  };
}

function storedMeeting(value: unknown): StoredMeetingRpcEntry {
  const item = record(value);
  exact(item, [
    "meeting_id", "title", "started_at", "duration_ms", "transcript_version", "status",
    "ingested_transcript_version", "transcribing", "recording", "audio", "ingestion",
  ]);
  if (typeof item.meeting_id !== "string" || !UUID_PATTERN.test(item.meeting_id)
    || typeof item.status !== "string" || (item.status !== "completed" && item.status !== "partial")
    || typeof item.transcribing !== "boolean" || typeof item.recording !== "boolean"
    || typeof item.title !== "string") {
    throw new Error("INVALID_RESPONSE");
  }
  const audio = storedAudio(item.audio);
  const ingestion = storedIngestion(item.ingestion);
  const transcriptVersion = nonnegativeInteger(item.transcript_version);
  // A version can only be ingested when it exists, and never beyond it.
  const ingested = nullableNonnegativeInteger(item.ingested_transcript_version);
  if (ingested !== null && ingested > transcriptVersion) throw new Error("INVALID_RESPONSE");
  if (ingestion.transcript_version !== null && ingestion.transcript_version > transcriptVersion) {
    throw new Error("INVALID_RESPONSE");
  }
  return {
    meeting_id: item.meeting_id,
    title: item.title,
    started_at: nullableTimestamp(item.started_at),
    duration_ms: nullableNonnegativeInteger(item.duration_ms),
    transcript_version: transcriptVersion,
    status: item.status,
    ingested_transcript_version: ingested,
    transcribing: item.transcribing,
    recording: item.recording,
    audio,
    ingestion,
  };
}

function storedMeetings(value: unknown): StoredMeetingsRpcValue {
  const item = record(value);
  exact(item, ["items"]);
  if (!Array.isArray(item.items)) throw new Error("INVALID_RESPONSE");
  return { items: item.items.map(storedMeeting) };
}

function storedTranscript(value: unknown, meetingId: string): StoredMeetingTranscriptRpcValue {
  const item = record(value);
  exact(item, [
    "meeting_id", "title", "transcript_version", "duration_ms", "started_at", "audio", "ingestion", "segments",
  ]);
  if (typeof item.meeting_id !== "string" || item.meeting_id !== meetingId || typeof item.title !== "string") {
    throw new Error("INVALID_RESPONSE");
  }
  if (!Array.isArray(item.segments)) throw new Error("INVALID_RESPONSE");
  const segments = item.segments.map(segment);
  // Segments are the transcript's order; a reply in another order is not trusted.
  if (segments.some((entry, index) => index > 0 && entry.seq <= segments[index - 1]!.seq)) {
    throw new Error("INVALID_RESPONSE");
  }
  const transcriptVersion = nonnegativeInteger(item.transcript_version);
  const ingestion = storedIngestion(item.ingestion);
  if (ingestion.transcript_version !== null && ingestion.transcript_version > transcriptVersion) {
    throw new Error("INVALID_RESPONSE");
  }
  return {
    meeting_id: item.meeting_id,
    title: item.title,
    transcript_version: transcriptVersion,
    duration_ms: nullableNonnegativeInteger(item.duration_ms),
    started_at: nullableTimestamp(item.started_at),
    audio: storedAudio(item.audio),
    ingestion,
    segments,
  };
}

function syncValue(value: unknown): StoredMeetingsSyncRpcValue {
  const item = record(value);
  exact(item, ["removed", "kept"]);
  return { removed: nonnegativeInteger(item.removed), kept: nonnegativeInteger(item.kept) };
}

function deleteMeetingValue(value: unknown, meetingId: string): StoredMeetingDeleteRpcValue {
  const shaped = record(value);
  if (shaped === null || shaped.meeting_id !== meetingId || typeof shaped.freed_bytes !== "number"
    || !Number.isSafeInteger(shaped.freed_bytes) || shaped.freed_bytes < 0) {
    throw new Error("INVALID_RESPONSE");
  }
  return { freed_bytes: shaped.freed_bytes, meeting_id: shaped.meeting_id };
}

function audioDeletedValue(value: unknown, meetingId: string): StoredMeetingAudioDeletedRpcValue {
  const item = record(value);
  exact(item, ["meeting_id", "freed_bytes"]);
  if (item.meeting_id !== meetingId) throw new Error("INVALID_RESPONSE");
  return { meeting_id: meetingId, freed_bytes: nonnegativeInteger(item.freed_bytes) };
}

/**
 * Mirrors `RecordingImportRpcResult` in the RPC contract; the contract copy is
 * merged separately and this local shape is checked against it there.
 */
export interface RecordingImportRpcResult {
  readonly outcome: "imported" | "cancelled";
  readonly meetingId: string | null;
  readonly jobId: string | null;
  readonly status: "processing" | null;
}

function importResult(value: unknown): RecordingImportRpcResult {
  const item = record(value);
  exact(item, ["outcome", "meetingId", "jobId", "status"]);
  if (item.outcome === "cancelled") {
    // Nothing was chosen, so there is nothing to point at.
    if (item.meetingId !== null || item.jobId !== null || item.status !== null) throw new Error("INVALID_RESPONSE");
    return { jobId: null, meetingId: null, outcome: "cancelled", status: null };
  }
  const meetingId = item.meetingId;
  const jobId = item.jobId;
  if (item.outcome !== "imported" || item.status !== "processing"
    || typeof meetingId !== "string" || !UUID_PATTERN.test(meetingId)
    || typeof jobId !== "string" || jobId === "") {
    throw new Error("INVALID_RESPONSE");
  }
  return { jobId, meetingId, outcome: "imported", status: "processing" };
}

async function call(
  rpc: ClientConnectionRpc,
  endpoint: string,
  payload: unknown,
  signal?: AbortSignal,
): Promise<unknown> {
  const result = await callRecordingRpc(rpc, endpoint, payload, signal);
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

/** The event channel lives under the recording mount, not on the RPC channel. */
const EVENT_CHANNEL_PATH = "/dsh-asr-recording/events";

function textOf(data: unknown): string {
  if (typeof data === "string") return data;
  throw new Error("INVALID_RESPONSE");
}

export class RecordingRpcClient {
  /**
   * @param rpc - the unary channel.
   * @param events - the live channel; without it every subscription polls.
   */
  constructor(
    private readonly rpc: ClientConnectionRpc,
    private readonly events?: RecordingEventSource,
  ) {}

  async prepareModels(signal?: AbortSignal): Promise<void> {
    if (await call(this.rpc, "models/prepare", {}, signal) !== null) throw new Error("INVALID_RESPONSE");
  }

  async state(signal?: AbortSignal): Promise<RecordingRpcStateValue> {
    return parseState(await call(this.rpc, "state", {}, signal));
  }

  async referenceCandidates(
    payload: MeetingReferenceRpcCandidatesPayload,
    signal?: AbortSignal,
  ): Promise<readonly MeetingReferenceRpcCandidate[]> {
    return referenceCandidates(await call(
      this.rpc,
      "references/candidates",
      payload,
      signal,
    ));
  }

  async resolveMeetingReference(
    payload: MeetingReferenceRpcResolvePayload,
    signal?: AbortSignal,
  ): Promise<MeetingReferenceRpcCandidate> {
    return referenceCandidate(await call(this.rpc, "references/resolve", payload, signal));
  }

  async control(
    payload: RecordingRpcControlPayload,
    signal?: AbortSignal,
  ): Promise<RecordingRpcView> {
    return parseRecordingRpcView(await call(this.rpc, "control", payload, signal));
  }

  async exportTranscript(
    payload: TranscriptExportRpcPayload,
    signal?: AbortSignal,
  ): Promise<TranscriptExportRpcValue> {
    return transcriptExportValue(await call(this.rpc, "transcripts/export", payload, signal));
  }

  /**
   * Opens the shell's file picker and queues the chosen audio for
   * transcription. A dismissed picker is an outcome, not a failure, so the
   * caller can stay silent about it.
   */
  async importAudio(signal?: AbortSignal): Promise<RecordingImportRpcResult> {
    return importResult(await call(this.rpc, "meetings/import", {}, signal));
  }


  /** Speaker label to display name for one meeting; unnamed labels are absent. */
  async speakerNames(
    payload: SpeakerNamesRpcPayload,
    signal?: AbortSignal,
  ): Promise<SpeakerNamesRpcValue> {
    const value = record(await call(this.rpc, "transcripts/speaker-names", payload, signal));
    exact(value, ["speaker_names"]);
    return { speaker_names: speakerNameMap(value.speaker_names) };
  }

  /** Replaces the stored attribution for one meeting; an empty map clears it. */
  async saveSpeakerNames(
    payload: SaveSpeakerNamesRpcPayload,
    signal?: AbortSignal,
  ): Promise<SpeakerNamesRpcValue> {
    const value = record(await call(this.rpc, "transcripts/save-speaker-names", payload, signal));
    exact(value, ["speaker_names"]);
    return { speaker_names: speakerNameMap(value.speaker_names) };
  }

  /** Lists CoreAudio devices through the signed helper. */
  async listDevices(signal?: AbortSignal): Promise<AudioDeviceInventoryRpc> {
    return audioDeviceInventory(await call(this.rpc, "devices/list", {}, signal));
  }

  /** Resolves the folder the user picked, or null when the dialog was cancelled. */
  async chooseTranscriptDirectory(signal?: AbortSignal): Promise<string | null> {
    const value = await call(this.rpc, "transcripts/choose-directory", {}, signal);
    if (value === null) return null;
    if (typeof value !== "string" || !value.startsWith("/")) throw new Error("INVALID_RESPONSE");
    return value;
  }

  /** Resolves the Open knowledge base folder the user picked, or null when cancelled. */
  async chooseOkfDirectory(signal?: AbortSignal): Promise<string | null> {
    const value = await call(this.rpc, "okf/choose-directory", {}, signal);
    if (value === null) return null;
    if (typeof value !== "string" || !value.startsWith("/")) throw new Error("INVALID_RESPONSE");
    return value;
  }

  /** Stored meetings, newest first, as the panel list shows them. */
  async listMeetings(payload: StoredMeetingsRpcPayload = {}, signal?: AbortSignal): Promise<StoredMeetingsRpcValue> {
    return storedMeetings(await call(this.rpc, "meetings/list", payload, signal));
  }

  /** One meeting's committed transcript with its audio and ingestion facts. */
  async meetingTranscript(
    payload: StoredMeetingTranscriptRpcPayload,
    signal?: AbortSignal,
  ): Promise<StoredMeetingTranscriptRpcValue> {
    return storedTranscript(await call(this.rpc, "meetings/transcript", payload, signal), payload.meeting_id);
  }

  /**
   * Asks the shell to reveal one meeting's audio. Resolves true when it was
   * revealed; false means the panel should offer its own open action instead.
   */
  async revealMeetingAudio(payload: StoredMeetingAudioRpcPayload, signal?: AbortSignal): Promise<boolean> {
    const value = await call(this.rpc, "meetings/audio/reveal", payload, signal);
    if (value === null) return false;
    if (value !== payload.meeting_id) throw new Error("INVALID_RESPONSE");
    return true;
  }

  /** Deletes one meeting's managed audio. Irreversible, so `confirm` is required. */
  /**
   * Delete a whole meeting: rows, transcript and audio file. The knowledge base
   * bundle is a separate derivative and is never touched by this.
   */
  async deleteMeeting(payload: { readonly meeting_id: string }, signal?: AbortSignal): Promise<StoredMeetingDeleteRpcValue> {
    return deleteMeetingValue(await call(this.rpc, "meetings/delete", payload, signal), payload.meeting_id);
  }

  async deleteMeetingAudio(
    payload: StoredMeetingAudioRpcPayload,
    signal?: AbortSignal,
  ): Promise<StoredMeetingAudioDeletedRpcValue> {
    if (payload.confirm !== true) throw new Error("CONFIRMATION_REQUIRED");
    return audioDeletedValue(await call(this.rpc, "meetings/audio/delete", payload, signal), payload.meeting_id);
  }

  /** Counts, or with `apply` drops, meetings whose knowledge-base file vanished. */
  async syncMeetings(payload: StoredMeetingsSyncRpcPayload = {}, signal?: AbortSignal): Promise<StoredMeetingsSyncRpcValue> {
    return syncValue(await call(this.rpc, "meetings/sync", payload, signal));
  }

  /** Starts one ingestion; the returned state is already the queued attempt. */
  async ingestMeeting(payload: OkfIngestRpcPayload, signal?: AbortSignal): Promise<OkfIngestRpcValue> {
    return okfIngestValue(await call(this.rpc, "okf/ingest", payload, signal));
  }

  /**
   * The recovery path for ingestion status: the event channel reports change,
   * this reports the state after a missed event or a reload.
   */
  async ingestionStatus(meetingId: string, signal?: AbortSignal): Promise<OkfIngestRpcValue> {
    return okfIngestValue(await call(this.rpc, "okf/ingest/status", { meeting_id: meetingId }, signal));
  }

  /**
   * Subscribes to invalidation events.
   *
   * Events push on the Connection's own socket; while that channel is missing,
   * closing, or reconnecting the subscription polls `onPoll` instead, so the
   * panel keeps up on every DSH series. A malformed event ends the channel
   * rather than reaching the listener. Unsubscribing is idempotent.
   */
  subscribeEvents(
    listener: (event: RecordingEventRpc) => void,
    onPoll: () => void,
    events: RecordingEventSource | undefined = this.events,
  ): RecordingEventSubscription {
    let stopped = false;
    let socket: ReturnType<RecordingEventSource["openWebSocket"]> | undefined;
    let polling: ReturnType<typeof setInterval> | undefined;
    let reconnect: ReturnType<typeof setTimeout> | undefined;
    let watchdog: ReturnType<typeof setTimeout> | undefined;
    let attempt = 0;

    const poll = () => {
      try { onPoll(); } catch { /* the panel owns its own refresh failures */ }
    };
    const startPolling = () => {
      if (stopped || polling !== undefined) return;
      poll();
      polling = setInterval(poll, EVENT_CHANNEL_POLL_MS);
    };
    const stopPolling = () => {
      clearInterval(polling);
      polling = undefined;
    };
    /** Drop the current socket without unsubscribing, and fall back to polling. */
    const lose = (closeCode?: number) => {
      if (stopped) return;
      clearTimeout(watchdog);
      watchdog = undefined;
      const lost = socket;
      socket = undefined;
      if (closeCode !== undefined && lost !== undefined) {
        try { lost.close(closeCode, "dropped"); } catch { /* already closed */ }
      }
      startPolling();
      if (closeCode === undefined) scheduleReconnect();
    };
    const scheduleReconnect = () => {
      if (stopped || reconnect !== undefined) return;
      attempt += 1;
      reconnect = setTimeout(() => { reconnect = undefined; open(); },
        Math.min(EVENT_CHANNEL_RETRY_MS * attempt, EVENT_CHANNEL_POLL_MS));
    };
    const open = () => {
      if (stopped) return;
      if (events === undefined) { startPolling(); return; }
      let candidate;
      try { candidate = events.openWebSocket(EVENT_CHANNEL_PATH); }
      catch { startPolling(); scheduleReconnect(); return; }
      socket = candidate;
      let opened = false;
      // A channel that neither opens nor errors must not leave the panel
      // without refreshes, so the watchdog falls back to polling.
      watchdog = setTimeout(() => { if (!opened) lose(); }, EVENT_CHANNEL_OPEN_MS);
      candidate.addEventListener("open", () => {
        if (stopped || socket !== candidate) return;
        opened = true;
        clearTimeout(watchdog);
        watchdog = undefined;
        attempt = 0;
        stopPolling();
        // Events published before this subscription are not replayable from
        // here, so one refetch after every (re)connect keeps the panel current.
        poll();
      });
      candidate.addEventListener("message", (message) => {
        if (stopped || socket !== candidate) return;
        let frame;
        try { frame = parseEventFrame(textOf(message.data)); }
        catch {
          // A malformed event never reaches the listener; the channel is no
          // longer trustworthy, so it is dropped and polling carries on.
          lose(1002);
          return;
        }
        if (frame !== null) listener(frame.event);
      });
      candidate.addEventListener("error", () => { if (!opened) lose(); });
      candidate.addEventListener("close", () => { if (socket === candidate) lose(); });
    };
    open();
    return {
      unsubscribe: () => {
        if (stopped) return;
        stopped = true;
        stopPolling();
        clearTimeout(reconnect);
        clearTimeout(watchdog);
        reconnect = undefined;
        watchdog = undefined;
        const closing = socket;
        socket = undefined;
        try { closing?.close(1000, "unsubscribed"); } catch { /* already closed */ }
      },
    };
  }
}
