import type { DatabaseSync } from "node:sqlite";
import type { OkfIngestionRecord } from "../okf/contracts.js";
import type { CommittedTranscriptSnapshot, IngestedVersionRecord, MeetingPage, MeetingRecord, StoredMeetingSummary } from "./types.js";
export declare const STORED_MEETING_LIMIT_DEFAULT = 20;
export declare const STORED_MEETING_LIMIT_MAX = 100;
/**
 * Latest attempt per meeting in one statement, so a list page stays one read and
 * never issues a query per row.
 */
export declare function latestIngestionByMeeting(database: DatabaseSync): ReadonlyMap<string, OkfIngestionRecord>;
/**
 * The panel's view of ingestion history in the frozen RPC vocabulary, or
 * `idle` when the meeting was never ingested. A `running` row that outlived its
 * host is reported as running: startup recovery, not a read, closes such a row.
 */
export declare function ingestedVersion(record: OkfIngestionRecord | undefined): IngestedVersionRecord;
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
export declare function listStoredMeetingRecords(database: DatabaseSync, input?: ListStoredMeetingRecordsInput): readonly StoredMeetingSummary[];
/**
 * One stored meeting with its transcript page. Each query opens its own read
 * transaction; the caller assembles the row and the page from one snapshot of
 * the committed version.
 */
export declare function getStoredMeetingPage(database: DatabaseSync, input: {
    readonly meetingId: string;
}): MeetingPage | null;
/** Every committed segment of one meeting, or none when nothing committed. */
export declare function getStoredMeetingTranscript(database: DatabaseSync, input: {
    readonly meetingId: string;
}): CommittedTranscriptSnapshot;
