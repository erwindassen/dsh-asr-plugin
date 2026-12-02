export const STDERR_TAIL_BYTES = 64 * 1024;
/**
 * Extra bytes kept from the head of the stream, beyond the tail window. A
 * native abort prints one very long status line, and a tail-only window drops
 * exactly that line when the process has written more since, which is the one
 * line needed to diagnose a crash.
 */
export const STDERR_HEAD_BYTES = 16 * 1024;
/**
 * Keeps the first `headBytes` and the last `maxBytes` of the stream. The tail
 * window stays exact so existing consumers keep their byte budget; the head is
 * additional and is only present when the stream actually overflowed.
 */
export async function drainStderrTail(stream, maxBytes = STDERR_TAIL_BYTES, headBytes = STDERR_HEAD_BYTES) {
    const chunks = [];
    let retainedBytes = 0;
    let totalBytes = 0;
    let head = "";
    const keepHead = Buffer.alloc(headBytes);
    let headBytesSeen = 0;
    try {
        for await (const rawChunk of stream) {
            const chunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk);
            totalBytes += chunk.byteLength;
            if (headBytesSeen < headBytes) {
                const take = Math.min(headBytes - headBytesSeen, chunk.byteLength);
                chunk.copy(keepHead, headBytesSeen, 0, take);
                headBytesSeen += take;
            }
            chunks.push(chunk);
            retainedBytes += chunk.byteLength;
            while (retainedBytes > maxBytes) {
                const first = chunks[0];
                const excess = retainedBytes - maxBytes;
                if (first.byteLength <= excess) {
                    chunks.shift();
                    retainedBytes -= first.byteLength;
                }
                else {
                    chunks[0] = first.subarray(excess);
                    retainedBytes -= excess;
                }
            }
        }
        head = keepHead.subarray(0, headBytesSeen).toString("utf8");
    }
    catch {
        // Diagnostics must never hide the protocol or process outcome.
    }
    const tail = Buffer.concat(chunks, retainedBytes).toString("utf8");
    if (totalBytes <= maxBytes)
        return { text: tail, truncated: false };
    return { text: `${head}\n... [stderr elided] ...\n${tail}`, truncated: true };
}
//# sourceMappingURL=stderr-tail.js.map