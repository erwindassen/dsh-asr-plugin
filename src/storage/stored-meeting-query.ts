import type { DatabaseSync } from "node:sqlite";

import type { OkfIngestionRecord } from "../okf/contracts.js";
import { inReadOperation } from "./database.js";
import { MeetingRepositoryError } from "./errors.js";
import {
  getCommittedTranscriptSnapshot as queryCommittedTranscriptSnapshot,
  getMeetingPage as queryMeetingPage,
} from "./meeting-query.js";
import { okfIngestionRecordFromRow, parseMeetingRow } from "./row-mappers.js";
import type {
  CommittedTranscriptSnapshot,
  IngestedVersionRecord,
  MeetingPage,
  MeetingRecord,
  StoredMeetingSummary,
} from "./types.js";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const STORED_MEETING_LIMIT_DEFAULT = 20;
export const STORED_MEETING_LIMIT_MAX = 100;

/**
 * Latest attempt per meeting in one statement, so a list page stays one read and
 * never issues a query per row.
 */
export function latestIngestionByMeeting(
  database: DatabaseSync,
): ReadonlyMap<string, OkfIngestionRecord> {
  const latest = new Map<string, OkfIngestionRecord>();
  for (const row of database.prepare(`
    SELECT meeting_id, transcript_version, directory, state, attempt,
      started_at_ms, finished_at_ms, error_code, error_message
    FROM okf_ingestion AS attempt
    WHERE NOT EXISTS (
      SELECT 1 FROM okf_ingestion AS newer
      WHERE newer.meeting_id = attempt.meeting_id
        AND (newer.started_at_ms > attempt.started_at_ms OR
             (newer.started_at_ms = attempt.started_at_ms AND
              newer.attempt > attempt.attempt))
    )
  `).all()) {
    const record = okfIngestionRecordFromRow(row);
    latest.set(record.meetingId, record);
  }
  return latest;
}

/**
 * The panel's view of ingestion history in the frozen RPC vocabulary, or
 * `idle` when the meeting was never ingested. A `running` row that outlived its
 * host is reported as running: startup recovery, not a read, closes such a row.
 */
export function ingestedVersion(
  record: OkfIngestionRecord | undefined,
): IngestedVersionRecord {
  if (record === undefined) {
    return {
      state: "idle",
      transcriptVersion: null,
      errorCode: null,
      startedAtMs: null,
      finishedAtMs: null,
    };
  }
  return {
    state: record.state,
    transcriptVersion: record.transcriptVersion,
    errorCode: record.errorCode ?? null,
    startedAtMs: record.startedAtMs,
    finishedAtMs: record.finishedAtMs ?? null,
  };
}

function storedLimit(limit: number | undefined): number {
  if (limit === undefined) return STORED_MEETING_LIMIT_DEFAULT;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > STORED_MEETING_LIMIT_MAX) {
    throw new MeetingRepositoryError("INVALID_INPUT", "Stored meeting limit is invalid");
  }
  return limit;
}

function requireMeetingId(meetingId: string): void {
  if (!UUID_PATTERN.test(meetingId)) {
    throw new MeetingRepositoryError("INVALID_INPUT", "Meeting id is invalid");
  }
}

export interface ListStoredMeetingRecordsInput {
  readonly limit?: number;
  /**
   * Whether a run other than the stored status still owns this meeting. The
   * caller knows the live application; storage only knows the row.
   */
  readonly isTranscribing?: (meeting: MeetingRecord) => boolean;
}

/**
 * Stored meetings, newest first. `deleting` rows are excluded: another query
 * already treats them as unreachable and their managed tree is being removed.
 */
export function listStoredMeetingRecords(
  database: DatabaseSync,
  input: ListStoredMeetingRecordsInput = {},
): readonly StoredMeetingSummary[] {
  const limit = storedLimit(input.limit);
  const isTranscribing = input.isTranscribing ?? ((meeting: MeetingRecord) =>
    meeting.status === "processing");
  return inReadOperation(() => {
    const latest = latestIngestionByMeeting(database);
    return database.prepare(`
      SELECT * FROM meetings WHERE status <> 'deleting'
      ORDER BY created_at_ms DESC, meeting_id DESC LIMIT ?
    `).all(limit).map((row) => {
      const meeting = parseMeetingRow(row);
      return {
        meeting,
        transcribing: isTranscribing(meeting),
        recording: meeting.status === "recording",
        ingestion: ingestedVersion(latest.get(meeting.meetingId)),
      };
    });
  });
}

/**
 * One stored meeting with its transcript page. Each query opens its own read
 * transaction; the caller assembles the row and the page from one snapshot of
 * the committed version.
 */
export function getStoredMeetingPage(
  database: DatabaseSync,
  input: { readonly meetingId: string },
): MeetingPage | null {
  requireMeetingId(input.meetingId);
  // Callers probe for existence, so absence is null rather than an exception;
  // invalid input still throws.
  return inReadOperation(() => {
    try {
      return queryMeetingPage(database, input);
    } catch (error) {
      if (error instanceof MeetingRepositoryError && error.code === "MEETING_NOT_FOUND") return null;
      throw error;
    }
  });
}

/** Every committed segment of one meeting, or none when nothing committed. */
export function getStoredMeetingTranscript(
  database: DatabaseSync,
  input: { readonly meetingId: string },
): CommittedTranscriptSnapshot {
  requireMeetingId(input.meetingId);
  return inReadOperation(() => queryCommittedTranscriptSnapshot(database, input.meetingId));
}
