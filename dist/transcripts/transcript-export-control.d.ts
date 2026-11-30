import type { MeetingRecord } from "../storage/types.js";
import type { ExportCommittedTranscriptInput, TranscriptExportReceipt } from "../transcript-projection/transcript-projection.js";
import type { SaveFilePicker } from "./save-file-picker.js";
import type { TranscriptExportControl } from "./transcript-export-contract.js";
export interface TranscriptExportMeetingSource {
    exportTranscript(input: ExportCommittedTranscriptInput): Promise<TranscriptExportReceipt>;
    getMeetingRecord(meetingId: string): MeetingRecord;
    /** Distinct labels of the committed transcript this export would read. */
    getCommittedSpeakerLabels(meetingId: string): readonly string[];
}
export interface TranscriptExportControlOptions {
    readonly meeting: TranscriptExportMeetingSource;
    readonly picker: SaveFilePicker;
    /** Native dialog headline; the locale decides the wording. */
    readonly pickerPrompt: () => string;
    /**
     * Folder the save dialog opens in. Only a convenience: the user still names
     * the file, and nothing is written anywhere the dialog did not return.
     */
    readonly defaultDirectory?: () => string | undefined;
}
export declare function createTranscriptExportControl(options: TranscriptExportControlOptions): TranscriptExportControl;
