import { extname, join } from "node:path";
import { TranscriptProjectionError } from "../transcript-projection/transcript-export-error.js";
import { PickerError } from "./directory-picker.js";
import { transcriptExportFileName } from "./export-filename.js";
import { assignedSpeakerNames, speakerNameProblems, } from "./speaker-attribution.js";
/**
 * Rejects a name map before the dialog opens or anything is written. Only
 * assigned names travel onward, so an identity map exports exactly the labels.
 */
function validatedSpeakerNames(source, request) {
    if (request.speakerNames === undefined)
        return undefined;
    const labels = Object.keys(request.speakerNames).length === 0
        ? []
        : source.getCommittedSpeakerLabels(request.meetingId);
    const problems = speakerNameProblems(labels, request.speakerNames);
    const unknown = problems.find((problem) => problem.kind === "unknown-label");
    if (unknown !== undefined) {
        throw new TranscriptProjectionError("EXPORT_SPEAKER_UNKNOWN", `Unknown speaker label: ${unknown.label}`);
    }
    const invalid = problems.find((problem) => problem.kind === "invalid-name");
    if (invalid !== undefined) {
        throw new TranscriptProjectionError("EXPORT_SPEAKER_INVALID", `Speaker name for label "${invalid.label}" is not in canonical form`);
    }
    const duplicate = problems.find((problem) => problem.kind === "duplicate-name");
    if (duplicate !== undefined) {
        throw new TranscriptProjectionError("EXPORT_SPEAKER_DUPLICATE", `Speaker name "${duplicate.name}" is assigned to more than one label`);
    }
    return assignedSpeakerNames(labels, request.speakerNames);
}
/**
 * Where the save dialog is allowed to start. The caller supplies a plain folder
 * name such as Documents; a folder that no longer exists simply lets the dialog
 * pick its own default instead of failing the export.
 */
function suggestedDirectory(read) {
    const candidate = read?.()?.trim();
    return candidate === undefined || candidate === "" ? undefined : candidate;
}
export function createTranscriptExportControl(options) {
    return {
        async exportTranscript(request, signal) {
            const meeting = options.meeting.getMeetingRecord(request.meetingId);
            // Saving opens a dialog, so a meeting without a committed transcript is
            // refused before the user is asked where to put an empty file.
            if (meeting.committedStatus === null) {
                throw new TranscriptProjectionError("TRANSCRIPT_NOT_COMMITTED", "This meeting has no committed transcript to save");
            }
            if (meeting.committedStatus === "empty") {
                throw new TranscriptProjectionError("TRANSCRIPT_EMPTY", "Committed transcript is empty");
            }
            const speakerNames = validatedSpeakerNames(options.meeting, request);
            const defaultName = transcriptExportFileName({
                createdAtMs: meeting.createdAtMs,
                meetingId: meeting.meetingId,
                recordingStartedAtMs: meeting.recordingStartedAtMs,
                title: meeting.title,
            }, "md");
            let destination;
            try {
                const suggested = suggestedDirectory(options.defaultDirectory);
                destination = await options.picker.chooseDestination({
                    defaultName,
                    prompt: options.pickerPrompt(),
                    ...(suggested === undefined ? {} : { defaultDirectory: suggested }),
                    ...(signal === undefined ? {} : { signal }),
                });
            }
            catch (error) {
                if (error instanceof PickerError) {
                    if (error.kind === "cancelled") {
                        throw new TranscriptProjectionError("CANCELLED_BY_USER", "Transcript save was cancelled");
                    }
                    throw new TranscriptProjectionError("EXPORT_PICKER_FAILED", "The save dialog could not be shown", { cause: error });
                }
                throw error;
            }
            if (destination === null) {
                throw new TranscriptProjectionError("CANCELLED_BY_USER", "Transcript save was cancelled");
            }
            // The dialog proposes the stamped name but the user may rename the file.
            // A name without the Markdown extension is completed here so the saved
            // file is still one .md, and the extension rule of the publisher holds.
            const outputPath = extname(destination) === ".md" ? destination : join(`${destination}.md`);
            const receipt = await options.meeting.exportTranscript({
                format: "md",
                includeSpeakers: request.includeSpeakers,
                includeTimestamps: request.includeTimestamps,
                meetingId: request.meetingId,
                outputPath,
                overwrite: false,
                ...(speakerNames === undefined ? {} : { speakerNames }),
                ...(signal === undefined ? {} : { signal }),
            });
            return {
                bytes: receipt.bytes,
                format: "md",
                meetingId: receipt.meetingId,
                outputPath: receipt.outputPath,
                segmentCount: receipt.segmentCount,
                transcriptVersion: receipt.transcriptVersion,
            };
        },
    };
}
//# sourceMappingURL=transcript-export-control.js.map