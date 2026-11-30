import type { SpeakerNameMap } from "./speaker-attribution.js";
/**
 * There is exactly one export action: save the committed transcript of one
 * meeting as a single Markdown file the user names in the native save dialog.
 * The format is fixed here rather than requested, so no caller can ask for a
 * folder, a second file or a different encoding.
 */
export interface TranscriptExportRequest {
    readonly includeSpeakers: boolean;
    readonly includeTimestamps: boolean;
    readonly meetingId: string;
    /** Optional speaker-label to display-name map; empty means keep the labels. */
    readonly speakerNames?: SpeakerNameMap;
}
export interface TranscriptExportOutcome {
    readonly bytes: number;
    readonly format: "md";
    readonly meetingId: string;
    /** Absolute path of the file the user saved; the only path this feature returns. */
    readonly outputPath: string;
    readonly segmentCount: number;
    readonly transcriptVersion: number;
}
/**
 * Host-side transcript export: shows the save dialog, derives the file name from
 * meeting metadata and delegates the write to the committed-transcript exporter
 * so managed-data and extension rules stay in one place.
 */
export interface TranscriptExportControl {
    exportTranscript(request: TranscriptExportRequest, signal?: AbortSignal): Promise<TranscriptExportOutcome>;
}
