import type { Readable } from "node:stream";
export declare const STDERR_TAIL_BYTES: number;
/**
 * Extra bytes kept from the head of the stream, beyond the tail window. A
 * native abort prints one very long status line, and a tail-only window drops
 * exactly that line when the process has written more since, which is the one
 * line needed to diagnose a crash.
 */
export declare const STDERR_HEAD_BYTES: number;
export interface StderrTail {
    readonly text: string;
    readonly truncated: boolean;
}
/**
 * Keeps the first `headBytes` and the last `maxBytes` of the stream. The tail
 * window stays exact so existing consumers keep their byte budget; the head is
 * additional and is only present when the stream actually overflowed.
 */
export declare function drainStderrTail(stream: Readable, maxBytes?: number, headBytes?: number): Promise<StderrTail>;
