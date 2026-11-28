import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RecordingRpcClient } from "./recording-rpc-client.js";
import type {
  OkfIngestRpcValue,
  RecordingEventRpc,
  StoredMeetingRpcEntry,
  StoredMeetingTranscriptRpcValue,
} from "../recording/rpc-contract.js";
import type { Translate } from "./RecordingPanel.js";

/** How many meetings the panel asks for; the host clamps to its own maximum. */
export const STORED_MEETINGS_LIMIT = 50;

/**
 * The fallback poll interval. Events are the primary source; this only runs
 * while the event channel is reconnecting, and it is a plain re-read rather
 * than an inferred change.
 */
export const STORED_MEETINGS_POLL_MS = 4_000;

export type IngestionFailure =
  | "notConfigured"
  | "noTranscript"
  | "busy"
  | "noModel"
  | "unavailable";

export interface MeetingIngestion {
  readonly running: boolean;
  readonly outcome: OkfIngestRpcValue | null;
  readonly failure: IngestionFailure | null;
  /** The host's own words for the last failure, shown under the alert. */
  readonly detail: string | null;
  readonly start: () => Promise<void>;
}

export interface StoredMeetings {
  readonly entries: readonly StoredMeetingRpcEntry[];
  readonly loading: boolean;
  readonly error: boolean;
  readonly selected: StoredMeetingRpcEntry | null;
  readonly transcript: StoredMeetingTranscriptRpcValue | null;
  readonly transcriptLoading: boolean;
  readonly transcriptError: string | null;
  readonly audioFailure: "delete" | "reveal" | null;
  readonly freedBytes: number | null;
  readonly select: (meetingId: string) => void;
  readonly clear: () => void;
  readonly reload: () => void;
  readonly openAudio: () => Promise<void>;
  readonly deleteAudio: () => Promise<void>;
  /** Delete one meeting entirely; the bundle keeps whatever it already holds. */
  readonly deleteMeeting: (meetingId: string) => Promise<void>;
  readonly meetingFailure: string | null;
  readonly clearedFailure: () => void;
  readonly ingestion: MeetingIngestion;
}

/**
 * Read the failure family out of a host code. The code may arrive wrapped in
 * an RPC error message, so the check is containment, not equality.
 */
export function ingestionFailure(cause: unknown): IngestionFailure {
  const code = cause instanceof Error ? cause.message : String(cause ?? "");
  if (code.includes("OKF_NOT_CONFIGURED")) return "notConfigured";
  if (code.includes("OKF_NO_TRANSCRIPT")) return "noTranscript";
  if (code.includes("OKF_BUSY")) return "busy";
  if (code.includes("OKF_NO_MODEL")) return "noModel";
  return "unavailable";
}

function failedState(state: OkfIngestRpcValue["state"]): boolean {
  return state === "failed";
}

function megabytes(bytes: number): string {
  return (bytes / 1_048_576).toFixed(bytes < 10_485_760 ? 1 : 0);
}

/**
 * One ingestion's lifecycle as the panel needs it: started by the user, kept
 * alive by the host, reported by events, with the status endpoint as the
 * recovery path after a missed event or a reload.
 */
export function useMeetingIngestion(options: {
  readonly client: RecordingRpcClient;
  readonly meetingId: string | null;
  readonly mounted: React.RefObject<boolean>;
  readonly onSettled: () => void;
}): MeetingIngestion {
  const { client, meetingId, mounted, onSettled } = options;
  const [outcome, setOutcome] = useState<OkfIngestRpcValue | null>(null);
  const [failure, setFailure] = useState<IngestionFailure | null>(null);
  const [detail, setDetail] = useState<string | null>(null);
  const request = useRef(0);
  const settled = useRef(onSettled);
  useEffect(() => { settled.current = onSettled; }, [onSettled]);

  // A new meeting starts from that meeting's own status, never the previous one's.
  useEffect(() => {
    request.current += 1;
    setFailure(null);
    setDetail(null);
    if (meetingId === null) { setOutcome(null); return; }
    const controller = new AbortController();
    void client.ingestionStatus(meetingId, controller.signal)
      .then(status => { if (mounted.current) setOutcome(status); })
      .catch(() => undefined);
    return () => controller.abort();
  }, [client, meetingId, mounted]);

  const apply = useCallback((next: OkfIngestRpcValue) => {
    setOutcome(next);
    if (next.state === "running") { setFailure(null); setDetail(null); }
    if (failedState(next.state)) {
      setFailure("unavailable");
      setDetail(next.message ?? next.error_code);
    }
    if (next.state === "succeeded") { setFailure(null); setDetail(null); }
  }, []);

  const start = useCallback(async () => {
    if (meetingId === null) return;
    const mine = ++request.current;
    setFailure(null);
    setDetail(null);
    try {
      const started = await client.ingestMeeting({ meeting_id: meetingId });
      if (mounted.current && request.current === mine) apply(started);
    } catch (cause) {
      if (!mounted.current || request.current !== mine) return;
      setFailure(ingestionFailure(cause));
      setDetail(cause instanceof Error ? cause.message : null);
    }
  }, [apply, client, meetingId, mounted]);

  const running = outcome?.state === "running";
  // While the host reports a run, the status endpoint supplies its progress and
  // its end. There is no client-side deadline: a healthy long run keeps running.
  useEffect(() => {
    if (!running || meetingId === null) return undefined;
    const controller = new AbortController();
    const timer = setInterval(() => {
      void client.ingestionStatus(meetingId, controller.signal)
        .then(status => {
          if (!mounted.current) return;
          apply(status);
          if (status.state !== "running") settled.current();
        })
        .catch(() => undefined);
    }, 2_000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [apply, client, meetingId, mounted, running]);

  return { running, outcome, failure, detail, start };
}

/**
 * The meeting list and the selected transcript.
 *
 * Invalidation events decide when to re-read; the list never guesses. The
 * fallback poll only runs while the event channel is reconnecting, and a
 * recording that ends triggers one more read so a new meeting appears.
 */
export function useStoredMeetings(options: {
  readonly client: RecordingRpcClient;
  readonly mounted: React.RefObject<boolean>;
  readonly active: boolean;
  readonly recordingPhase: string | null;
  readonly translate: Translate;
}): StoredMeetings {
  const { client, mounted, active, recordingPhase, translate } = options;
  const [entries, setEntries] = useState<readonly StoredMeetingRpcEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [transcript, setTranscript] = useState<StoredMeetingTranscriptRpcValue | null>(null);
  const [transcriptError, setTranscriptError] = useState<string | null>(null);
  const [transcriptLoading, setTranscriptLoading] = useState(false);
  const [audioFailure, setAudioFailure] = useState<"delete" | "reveal" | null>(null);
  const [freedBytes, setFreedBytes] = useState<number | null>(null);
  const tick = useRef(0);
  const wasCapturing = useRef(false);

  const reload = useCallback(() => {
    const mine = ++tick.current;
    void client.listMeetings({ limit: STORED_MEETINGS_LIMIT })
      .then(value => {
        if (!mounted.current || tick.current !== mine) return;
        setEntries(value.items);
        setError(false);
        setLoading(false);
      })
      .catch(() => {
        if (!mounted.current || tick.current !== mine) return;
        setError(true);
        setLoading(false);
      });
  }, [client, mounted]);

  // The channel is the source of truth for "something changed".
  useEffect(() => {
    if (!active) return undefined;
    const subscription = client.subscribeEvents(
      (_event: RecordingEventRpc) => { reload(); },
      () => reload(),
    );
    return () => subscription.unsubscribe();
  }, [active, client, reload]);

  useEffect(() => {
    if (!active) return;
    reload();
  }, [active, reload]);

  // A recording that ends produces one meeting that is not in the list yet.
  useEffect(() => {
    const capturing = recordingPhase === "recording" || recordingPhase === "paused"
      || recordingPhase === "finalizing" || recordingPhase === "starting";
    if (wasCapturing.current && !capturing) reload();
    wasCapturing.current = capturing;
  }, [recordingPhase, reload]);

  const selected = useMemo(
    () => entries.find(entry => entry.meeting_id === selectedId) ?? null,
    [entries, selectedId],
  );

  useEffect(() => {
    if (selectedId === null) { setTranscript(null); setTranscriptError(null); return undefined; }
    const controller = new AbortController();
    setTranscriptLoading(true);
    setTranscriptError(null);
    void client.meetingTranscript({ meeting_id: selectedId }, controller.signal)
      .then(value => {
        if (!mounted.current) return;
        setTranscript(value);
        setTranscriptLoading(false);
      })
      .catch(cause => {
        if (!mounted.current) return;
        setTranscript(null);
        setTranscriptError(cause instanceof Error ? cause.message : "TRANSCRIPT_UNAVAILABLE");
        setTranscriptLoading(false);
      });
    return () => controller.abort();
  }, [client, mounted, selectedId]);

  // The selected row can disappear (sync, deletion); drop the selection then.
  useEffect(() => {
    if (selectedId !== null && !loading && !error && !entries.some(entry => entry.meeting_id === selectedId)) {
      setSelectedId(null);
    }
  }, [entries, error, loading, selectedId]);

  const select = useCallback((meetingId: string) => {
    setAudioFailure(null);
    setFreedBytes(null);
    setSelectedId(meetingId);
  }, []);
  const clear = useCallback(() => {
    setSelectedId(null);
    setAudioFailure(null);
    setFreedBytes(null);
  }, []);

  const audioMeetingId = transcript?.meeting_id ?? selected?.meeting_id ?? null;
  const openAudio = useCallback(async () => {
    if (audioMeetingId === null) return;
    setAudioFailure(null);
    try {
      await client.revealMeetingAudio({ meeting_id: audioMeetingId });
    } catch {
      if (mounted.current) setAudioFailure("reveal");
    }
  }, [audioMeetingId, client, mounted]);

  const deleteAudio = useCallback(async () => {
    if (audioMeetingId === null) return;
    setAudioFailure(null);
    try {
      const result = await client.deleteMeetingAudio({ meeting_id: audioMeetingId, confirm: true });
      if (!mounted.current) return;
      setFreedBytes(result.freed_bytes);
      setTranscript(current => current === null ? current
        : { ...current, audio: { present: false, size_bytes: 0, removable: false } });
      reload();
    } catch {
      if (mounted.current) setAudioFailure("delete");
    }
  }, [audioMeetingId, client, mounted, reload]);

  const [meetingFailure, setMeetingFailure] = useState<string | null>(null);
  const deleteMeeting = useCallback(async (meetingId: string) => {
    setMeetingFailure(null);
    try {
      await client.deleteMeeting({ meeting_id: meetingId });
      if (!mounted.current) return;
      setTranscript(current => current?.meeting_id === meetingId ? null : current);
      setFreedBytes(null);
      reload();
    } catch {
      if (mounted.current) setMeetingFailure(translate("panel.deleteMeetingFailed"));
    }
  }, [client, mounted, reload, translate]);
  const clearedFailure = useCallback(() => setMeetingFailure(null), []);

  const ingestion = useMeetingIngestion({
    client, meetingId: audioMeetingId, mounted, onSettled: reload,
  });

  const failureText = audioFailure === null ? null : audioFailure === "delete"
    ? translate("panel.audioDeleteFailed") : translate("panel.audioRevealFailed");

  return {
    entries, loading, error, selected, transcript, transcriptLoading,
    transcriptError: transcriptError === null ? null : failureText === null ? transcriptError : transcriptError,
    audioFailure, freedBytes, select, clear, reload, openAudio, deleteAudio,
    deleteMeeting, meetingFailure, clearedFailure, ingestion,
  };
}

/** Format freed bytes for the confirmation line. */
export function freedLabel(bytes: number, translate: Translate): string {
  return translate("panel.audioDeleted", { megabytes: megabytes(bytes) });
}
