import { buildRecordingTimeline, } from "./recording-timeline.js";
import { PCM_SAMPLE_RATE } from "./wav-reader.js";
/**
 * Resumed capture continues a meeting that already had audio. The capture
 * binary restarts its own clock near zero, so the helper rebases every chunk
 * it publishes onto the meeting origin. A resume that lands after a pause
 * therefore leaves a hole in the track that was not running while paused.
 *
 * Playing that hole as silence would invent audio the user never recorded and
 * would shorten nothing: the meeting duration is captured audio, so the hole is
 * compacted away and the chunks after it move back to the first free frame of
 * their track. Compaction is derived, so recovery and finalization reach the
 * same layout from the same files.
 *
 * Invariants kept by this function:
 * - the timeline origin never moves, so the live draft and authoritative
 *   readers never have to reset on a pause or a resume;
 * - the timeline never shrinks, because every retained end frame keeps its
 *   relative order and a gap that is compacted cannot be re-opened;
 * - no chunk is ever shorter than one frame: compaction only moves chunks and
 *   removes empty space, it never truncates audio.
 */
export function compactRecordingTimeline(timeline) {
    if (!hasGap(timeline))
        return timeline;
    const compacted = [];
    for (const track of ["mic", "system"]) {
        const chunks = timeline.chunks
            .filter((chunk) => chunk.track === track)
            .sort((left, right) => left.startFrame - right.startFrame || left.endFrame - right.endFrame);
        let cursor = 0;
        for (const chunk of chunks) {
            const startFrame = cursor;
            const startUs = timeline.originUs + microsecondsForFrames(startFrame);
            compacted.push({
                id: chunk.id,
                track,
                startUs,
                endUs: startUs + microsecondsForFrames(chunk.frameCount),
                frameCount: chunk.frameCount,
            });
            cursor = startFrame + chunk.frameCount;
        }
    }
    return buildRecordingTimeline(compacted);
}
function microsecondsForFrames(frames) {
    return Math.round((frames * 1_000_000) / PCM_SAMPLE_RATE);
}
/**
 * The smallest hole worth moving audio for.
 *
 * Where a track sits relative to the other is not a hole in the meeting: a track
 * that starts later than its sibling has simply not been capturing yet, because
 * the two never begin on the same microsecond. Only a hole *inside* a track,
 * after it has already produced audio, can come from a pause, and only a hole of
 * human length can, since frame rounding shifts a chunk boundary by a frame at
 * most.
 */
const MIN_PAUSED_FRAMES = 2;
/** True when a track captured audio after a hole where it should have been recording. */
function hasGap(timeline) {
    for (const track of ["mic", "system"]) {
        const chunks = timeline.chunks
            .filter((chunk) => chunk.track === track)
            .sort((left, right) => left.startFrame - right.startFrame);
        let cursor = null;
        for (const chunk of chunks) {
            if (cursor !== null && chunk.startFrame - cursor > MIN_PAUSED_FRAMES)
                return true;
            cursor = cursor === null ? chunk.endFrame : Math.max(cursor, chunk.endFrame);
        }
    }
    return false;
}
//# sourceMappingURL=recording-timeline-compaction.js.map