import {
  MAX_PCM_RANGE_FRAMES,
  PCM_SAMPLE_RATE,
  type Pcm16WavMetadata,
  type Pcm16WavReader,
} from "./wav-reader.js";
import {
  renderRecordingWindow,
  type RecordingChunkReader,
  type RecordingTimeline,
  type RecordingTimelineChunk,
} from "./recording-timeline.js";

export class RecordingTimelineChangedError extends Error {
  readonly code = "INVALID_RECORDING_TIMELINE" as const;

  constructor(message: string) {
    super(message);
    this.name = "RecordingTimelineChangedError";
  }
}

function invalid(message: string): never {
  throw new RecordingTimelineChangedError(message);
}

function assertRange(start: number, end: number, frameCount: number): void {
  if (
    !Number.isSafeInteger(start) || !Number.isSafeInteger(end) ||
    start < 0 || end < start || end > frameCount || end - start > MAX_PCM_RANGE_FRAMES
  ) invalid("Recording timeline PCM range is invalid");
}

function positionKey(chunk: RecordingTimelineChunk): string {
  return `${chunk.id}:${chunk.startFrame}:${chunk.endFrame}`;
}

export class RecordingTimelineReader implements Pcm16WavReader {
  /**
   * Frame positions already handed to a consumer. Compaction moves later
   * chunks backwards after a pause, so "new chunk before the watermark" is no
   * longer a corruption signal on its own; reusing a frame range that was
   * already read is. Known chunks are remembered with their position so a
   * chunk can be moved exactly once and never twice.
   */
  private readonly placed = new Set<string>();
  private closed = false;
  private reading = false;

  constructor(
    private timeline: RecordingTimeline,
    private readonly readChunk: RecordingChunkReader,
  ) {
    for (const chunk of timeline.chunks) this.placed.add(positionKey(chunk));
  }

  get metadata(): Pcm16WavMetadata {
    const frameCount = this.timeline.frameCount;
    return {
      bitDepth: 16,
      channels: 1,
      dataByteLength: frameCount * 2,
      dataOffset: 44,
      durationMs: Math.ceil((frameCount * 1_000) / PCM_SAMPLE_RATE),
      frameCount,
      sampleRate: PCM_SAMPLE_RATE,
    };
  }

  update(timeline: RecordingTimeline, immutableThroughFrame = this.timeline.frameCount): void {
    if (this.closed) invalid("Recording timeline reader is closed");
    if (
      !Number.isSafeInteger(immutableThroughFrame) || immutableThroughFrame < 0 ||
      immutableThroughFrame > this.timeline.frameCount
    ) invalid("Recording timeline watermark is invalid");
    if (timeline.originUs !== this.timeline.originUs) invalid("Recording timeline origin changed");
    if (timeline.frameCount < this.timeline.frameCount) invalid("Recording timeline became shorter");
    const known = new Set(this.timeline.chunks.map((chunk) => chunk.id));
    for (const chunk of timeline.chunks) {
      if (this.placed.has(positionKey(chunk))) continue;
      if (known.has(chunk.id) && chunk.endFrame <= immutableThroughFrame) {
        // A chunk that was already final cannot lose or gain audio; only the
        // space before it may disappear.
        const previous = this.timeline.chunks.find((value) => value.id === chunk.id)!;
        if (chunk.frameCount !== previous.frameCount) {
          invalid("Recording timeline history changed");
        }
      } else if (chunk.startFrame < immutableThroughFrame) {
        invalid("Recording timeline history changed");
      }
    }
    this.timeline = timeline;
    for (const chunk of timeline.chunks) this.placed.add(positionKey(chunk));
  }

  async close(): Promise<void> {
    this.closed = true;
  }

  async readFrames(startFrame: number, endFrame: number): Promise<Float32Array> {
    const output = new Float32Array(endFrame - startFrame);
    await this.readFramesInto(startFrame, endFrame, output);
    return output;
  }

  async readFramesInto(
    startFrame: number,
    endFrame: number,
    target: Float32Array,
    targetOffset = 0,
  ): Promise<void> {
    assertRange(startFrame, endFrame, this.timeline.frameCount);
    if (
      !(target instanceof Float32Array) || !Number.isSafeInteger(targetOffset) ||
      targetOffset < 0 || targetOffset + endFrame - startFrame > target.length
    ) invalid("Recording timeline PCM target is invalid");
    if (this.closed || this.reading) invalid("Recording timeline reader is unavailable");
    if (startFrame === endFrame) return;
    this.reading = true;
    try {
      target.set(
        await renderRecordingWindow(this.timeline, startFrame, endFrame, this.readChunk),
        targetOffset,
      );
    } finally {
      this.reading = false;
    }
  }
}
