import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";

import type { StoredMeetingsSyncRpcValue } from "../recording/rpc-contract.js";
import { MeetingRepositoryError } from "../storage/errors.js";
import { getStoredMeetingPage, listStoredMeetingRecords } from "../storage/stored-meeting-query.js";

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

const TRANSCRIPT_DIRECTORY = "transcripts";
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function bundlePort(options: StoredMeetingSyncOptions): StoredMeetingBundlePort {
  return typeof options.bundle === "function" ? options.bundle() : options.bundle;
}

/** Bundle-relative path of the artifact ingestion writes for one meeting. */
export function storedTranscriptPath(meetingId: string): string {
  return `${TRANSCRIPT_DIRECTORY}/${meetingId}.md`;
}

/**
 * `meetings/sync`: reports which stored artifacts outlived their meeting and,
 * with `apply`, deletes them. Only files named after a meeting id we know are
 * touched, and only inside `transcripts/`, so a hand-written note in the bundle
 * survives.
 */
export function createStoredMeetingSync(options: StoredMeetingSyncOptions): {
  sync(input: { readonly apply?: boolean }, signal?: AbortSignal): Promise<StoredMeetingsSyncRpcValue>;
} {
  return {
    async sync(input, signal): Promise<StoredMeetingsSyncRpcValue> {
      // Checked through a call so the narrowing below survives the loop body.
      const stopped = (): boolean => signal?.aborted === true;
      if (stopped()) {
        throw new MeetingRepositoryError("INVALID_INPUT", "The request was cancelled");
      }
      const port = bundlePort(options);
      const root = port.directory;
      if (root === null) {
        // No bundle means nothing can be orphaned in it.
        return { kept: 0, removed: 0 };
      }
      const directory = join(root, TRANSCRIPT_DIRECTORY);
      let names: string[];
      try {
        names = await readdir(directory);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return { kept: 0, removed: 0 };
        throw new MeetingRepositoryError("STORAGE_FAILURE", "The knowledge base could not be read");
      }
      const database = options.database();
      const live = new Set(listStoredMeetingRecords(database, {}).map(({ meeting }) => meeting.meetingId));
      // A file is stale only when its meeting left the store entirely; a meeting
      // that merely lost its audio, or got a newer transcript version, keeps it.
      const stale: { name: string; meetingId: string }[] = [];
      for (const name of names) {
        if (!name.endsWith(".md")) continue;
        const meetingId = name.slice(0, -".md".length);
        if (live.has(meetingId)) continue;
        // Only a well-formed id can name a meeting; `retro-note.md` is a person's
        // own note and `notes.md` is not an artifact at all.
        if (!UUID_PATTERN.test(meetingId)) continue;
        if (getStoredMeetingPage(database, { meetingId }) !== null) continue;
        stale.push({ name, meetingId });
      }

      if (input.apply !== true) return { kept: names.length - stale.length, removed: stale.length };

      let removed = 0;
      for (const { name } of stale) {
        if (stopped()) break;
        if (await port.hasArtifact(join(TRANSCRIPT_DIRECTORY, name))) {
          try {
            await rm(join(directory, name), { force: true });
            removed += 1;
          } catch {
            // A file we cannot remove is reported as kept by simply not counting
            // it; retrying the sync is the recovery path.
          }
        }
      }
      return { kept: names.length - removed, removed };
    },
  };
}
