import { type RecordingTimeline } from "./recording-timeline.js";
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
export declare function compactRecordingTimeline(timeline: RecordingTimeline): RecordingTimeline;
