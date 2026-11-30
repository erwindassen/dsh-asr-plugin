import type { DatabaseSync } from "node:sqlite";
import type { StoredMeetingsSyncRpcValue } from "../recording/rpc-contract.js";
/**
 * The knowledge base as far as the panel is concerned: one Markdown file per
 * ingested meeting under `transcripts/`, named by meeting id. Ingestion owns the
 * layout; this module only lists and prunes.
 */
export interface StoredMeetingBundlePort {
    /** Absolute bundle root, or null when ingestion is switched off. */
    readonly directory: string | null;
    /** True when the bundle still holds an artifact for this meeting. */
    hasArtifact(transcriptPath: string): Promise<boolean>;
}
export interface StoredMeetingSyncOptions {
    readonly database: () => DatabaseSync;
    readonly bundle: StoredMeetingBundlePort | (() => StoredMeetingBundlePort);
}
/** Bundle-relative path of the artifact ingestion writes for one meeting. */
export declare function storedTranscriptPath(meetingId: string): string;
/**
 * `meetings/sync`: reports which stored artifacts outlived their meeting and,
 * with `apply`, deletes them. Only files named after a meeting id we know are
 * touched, and only inside `transcripts/`, so a hand-written note in the bundle
 * survives.
 */
export declare function createStoredMeetingSync(options: StoredMeetingSyncOptions): {
    sync(input: {
        readonly apply?: boolean;
    }, signal?: AbortSignal): Promise<StoredMeetingsSyncRpcValue>;
};
