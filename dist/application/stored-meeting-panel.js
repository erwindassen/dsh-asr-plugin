import { MeetingRepositoryError } from "../storage/errors.js";
import { getStoredMeetingTranscript, ingestedVersion, latestIngestionByMeeting, listStoredMeetingRecords, STORED_MEETING_LIMIT_DEFAULT, } from "../storage/stored-meeting-query.js";
function aborted(signal) {
    if (signal?.aborted === true) {
        throw new MeetingRepositoryError("INVALID_INPUT", "The request was cancelled");
    }
}
function isoDate(epochMs) {
    return epochMs === null ? null : new Date(epochMs).toISOString();
}
/** Only a committed transcript can be shown; anything else renders as empty. */
function storedStatus(meeting) {
    if (meeting.committedStatus === "partial")
        return "partial";
    if (meeting.committedStatus === "completed")
        return "completed";
    // A committed transcript the run left empty still has to be representable in
    // the frozen vocabulary, which has no third value for it.
    return "completed";
}
/** The committed transcript version, or null before anything was committed. */
function committedVersion(meeting) {
    if (meeting.committedStatus === null)
        return null;
    return meeting.transcriptVersion > 0 ? meeting.transcriptVersion : null;
}
function audioValue(audio) {
    return {
        present: audio.present,
        removable: audio.removable,
        size_bytes: audio.present ? audio.sizeBytes : 0,
    };
}
function ingestionValue(ingestion) {
    return {
        error_code: ingestion.errorCode,
        finished_at_ms: ingestion.finishedAtMs,
        started_at_ms: ingestion.startedAtMs,
        state: ingestion.state,
        transcript_version: ingestion.transcriptVersion,
    };
}
function segmentValue(segment) {
    return {
        endMs: segment.endMs,
        seq: segment.seq,
        speakerLabel: segment.speakerLabel.trim() === "" ? null : segment.speakerLabel,
        startMs: segment.startMs,
        text: segment.text,
    };
}
/**
 * The ingested version the browser should compare against. The knowledge base
 * records the transcript version it summarised; the panel only reports it when
 * that attempt succeeded, so a failed run never looks like fresh knowledge.
 */
function ingestedTranscriptVersion(meeting, ingestion) {
    if (ingestion.state !== "succeeded")
        return null;
    const version = ingestion.transcriptVersion;
    if (version === null || version !== committedVersion(meeting))
        return null;
    return version;
}
async function entryFor(summary, options) {
    const { meeting } = summary;
    const active = options.activeJobIdFor?.(meeting) ?? null;
    const audio = await options.audio(meeting.meetingId, { active: active !== null });
    return {
        audio: audioValue(audio),
        duration_ms: meeting.durationMs,
        ingested_transcript_version: ingestedTranscriptVersion(meeting, summary.ingestion),
        ingestion: ingestionValue(summary.ingestion),
        meeting_id: meeting.meetingId,
        recording: summary.recording,
        started_at: isoDate(meeting.recordingStartedAtMs ?? meeting.createdAtMs),
        status: storedStatus(meeting),
        title: meeting.title,
        transcribing: summary.transcribing,
        transcript_version: committedVersion(meeting) ?? 0,
    };
}
export function createStoredMeetingPanel(options) {
    return {
        async listMeetings(input, signal) {
            aborted(signal);
            const database = options.database();
            const summaries = listStoredMeetingRecords(database, {
                ...(input.limit === undefined ? {} : { limit: input.limit }),
                ...(options.activeJobIdFor === undefined
                    ? {}
                    : { isTranscribing: (meeting) => options.activeJobIdFor?.(meeting) !== null }),
            });
            const items = [];
            for (const summary of summaries) {
                aborted(signal);
                items.push(await entryFor(summary, options));
            }
            return { items };
        },
        async ingest(meetingId, force, signal) {
            aborted(signal);
            if (options.ingestion === undefined) {
                throw new MeetingRepositoryError("INVALID_INPUT", "The knowledge base is not configured");
            }
            return options.ingestion.start(meetingId, { force });
        },
        async ingestionStatus(meetingId) {
            if (options.ingestion === undefined) {
                throw new MeetingRepositoryError("INVALID_INPUT", "The knowledge base is not configured");
            }
            return options.ingestion.status(meetingId);
        },
        async meetingTranscript(input, signal) {
            aborted(signal);
            const database = options.database();
            const snapshot = getStoredMeetingTranscript(database, { meetingId: input.meetingId });
            const meeting = snapshot.meeting;
            const active = options.activeJobIdFor?.(meeting) ?? null;
            const audio = await options.audio(meeting.meetingId, { active: active !== null });
            aborted(signal);
            if (meeting.committedStatus === null) {
                throw new MeetingRepositoryError("INVALID_MEETING_STATE", "Meeting has no committed transcript");
            }
            const ingestion = ingestedVersion(latestIngestionByMeeting(database).get(meeting.meetingId));
            return {
                audio: audioValue(audio),
                duration_ms: meeting.durationMs,
                ingestion: ingestionValue(ingestion),
                meeting_id: meeting.meetingId,
                segments: snapshot.segments.map(segmentValue),
                started_at: isoDate(meeting.recordingStartedAtMs ?? meeting.createdAtMs),
                title: meeting.title,
                transcript_version: committedVersion(meeting) ?? 0,
            };
        },
    };
}
/** Re-exported so the RPC layer can bound `meetings/list` without importing storage. */
export const STORED_MEETING_DEFAULT_LIMIT = STORED_MEETING_LIMIT_DEFAULT;
//# sourceMappingURL=stored-meeting-panel.js.map