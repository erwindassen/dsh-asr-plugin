/**
 * Invalidation events the host publishes for the panel. They travel both over
 * the event channel and through a Cordis context, so the recorder stays a
 * plain synchronous callback.
 */
export const PANEL_EVENT_MEETINGS_CHANGED = "dsh-asr/panel:meetings-changed";
export const PANEL_EVENT_RECORDING_CHANGED = "dsh-asr/panel:recording-changed";
/** Route path the browser opens for the event channel. */
export const PANEL_EVENT_CHANNEL_PATH = "/dsh-asr-recording/events";
const SUBSCRIBE_REQUEST_LINE = /^GET \S+ HTTP\/1\.[01]$/u;
const MAX_SUBSCRIBERS = 16;
const HEARTBEAT_MS = 20_000;
const REPLAY_BYTES = 64 * 1024;
const RESPONSE_HEAD = "HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\ncache-control: no-store\r\n"
    + "connection: keep-alive\r\nx-accel-buffering: no\r\n\r\n";
const REFUSAL = "HTTP/1.1 426 Upgrade Required\r\nconnection: close\r\n"
    + "sec-websocket-version: 13\r\ncontent-length: 0\r\n\r\n";
function isSocket(value) {
    const candidate = value;
    return typeof candidate.write === "function" && typeof candidate.destroy === "function"
        && typeof candidate.on === "function" && typeof candidate.writableEnded === "boolean";
}
function isUpgrade(request, head) {
    const candidate = request;
    return typeof candidate.method === "string" && typeof candidate.url === "string" && Buffer.isBuffer(head)
        && SUBSCRIBE_REQUEST_LINE.test(`${candidate.method} ${candidate.url} HTTP/1.1`);
}
function pathOf(url) {
    const query = url.indexOf("?");
    return query === -1 ? url : url.slice(0, query);
}
function lastSequence(value) {
    const raw = Array.isArray(value) ? value[0] : value;
    if (typeof raw !== "string" || !/^\d{1,15}$/u.test(raw))
        return null;
    const parsed = Number(raw);
    return Number.isSafeInteger(parsed) ? parsed : null;
}
/**
 * Fan-out for the panel's invalidation envelope.
 *
 * An event names what changed and never carries the changed row, so a
 * subscriber refetches only what it shows. Frames are numbered so a short
 * disconnect is repaired by replay rather than a blind refetch. No write is
 * ever awaited and no subscriber can stall another: a socket that refuses
 * bytes gets them buffered, and losing the buffer costs one `resync`.
 */
export class PanelEventHub {
    subscribers = new Map();
    nextId = 0;
    sequence = 0;
    history = [];
    historyBytes = 0;
    heartbeat = null;
    /** Number of attached subscribers. */
    get subscriberCount() {
        return this.subscribers.size;
    }
    /** Sequence number of the newest published frame. */
    get lastSequence() {
        return this.sequence;
    }
    /**
     * Accept one upgraded socket for `channel` and return its detach function, or
     * null when the upgrade is not a subscription for that channel.
     */
    accept(upgrade, channel = PANEL_EVENT_CHANNEL_PATH) {
        const { request, socket, head } = upgrade;
        if (!isUpgrade(request, head) || !isSocket(socket)) {
            if (isSocket(socket))
                socket.destroy();
            return null;
        }
        if (pathOf(request.url) !== channel || this.subscribers.size >= MAX_SUBSCRIBERS) {
            // Answering an unsupported upgrade keeps the client from hanging; the
            // client treats it as an unavailable channel and polls instead.
            refuse(socket);
            return null;
        }
        const header = request.headers["last-event-id"];
        return this.attach(socket, lastSequence(Array.isArray(header) ? header[0] : header));
    }
    /** Publish one invalidation envelope to every subscriber. */
    publish(event) {
        this.sequence += 1;
        const frame = `id: ${this.sequence}\ndata: ${JSON.stringify(event)}\n\n`;
        this.history.push({ sequence: this.sequence, frame });
        this.historyBytes += frame.length;
        while (this.historyBytes > REPLAY_BYTES && this.history.length > 1) {
            const dropped = this.history.shift();
            this.historyBytes -= dropped === undefined ? 0 : dropped.frame.length;
        }
        for (const subscriber of [...this.subscribers.values()])
            this.write(subscriber, frame);
        this.settle();
    }
    /** Detach every subscriber and stop the heartbeat. Sockets stay with their owner. */
    close() {
        for (const id of [...this.subscribers.keys()])
            this.detach(id);
        this.settle();
    }
    attach(socket, lastEventId) {
        const id = this.nextId++;
        const subscriber = {
            socket,
            onClose: () => { this.detach(id); },
            // A browser closing an EventSource closes its write side. HTTP upgrade
            // sockets are half-open by default, so without handling `end` the
            // subscriber and its heartbeat would outlive the client.
            onEnd: () => {
                this.detach(id);
                try {
                    socket.destroy();
                }
                catch { /* already gone */ }
            },
            onDrain: () => { this.flush(id); },
            pending: [],
            pendingBytes: 0,
            blocked: false,
            overflowed: false,
        };
        this.subscribers.set(id, subscriber);
        socket.on("close", subscriber.onClose);
        socket.on("error", subscriber.onClose);
        socket.on("end", subscriber.onEnd);
        socket.on("drain", subscriber.onDrain);
        safeWrite(socket, RESPONSE_HEAD);
        if (lastEventId === null) {
            // A fresh client fetches the current truth; history only serves clients
            // that come back with the id they last saw.
            this.history.length = 0;
            this.historyBytes = 0;
        }
        else {
            for (const entry of this.history) {
                if (entry.sequence > lastEventId)
                    this.write(subscriber, entry.frame);
            }
        }
        this.settle();
        return () => { this.detach(id); };
    }
    detach(id) {
        const subscriber = this.subscribers.get(id);
        if (subscriber === undefined)
            return;
        this.subscribers.delete(id);
        subscriber.pending.length = 0;
        subscriber.pendingBytes = 0;
        try {
            subscriber.socket.off?.("close", subscriber.onClose);
            subscriber.socket.off?.("error", subscriber.onClose);
            subscriber.socket.off?.("end", subscriber.onEnd);
            subscriber.socket.off?.("drain", subscriber.onDrain);
        }
        catch {
            // Some carriers expose only `on`; their socket is already gone.
        }
        this.settle();
    }
    write(subscriber, frame) {
        if (!this.subscribers.has(this.idOf(subscriber)))
            return;
        if (subscriber.blocked || subscriber.pending.length > 0 || subscriber.overflowed) {
            subscriber.pendingBytes += frame.length;
            if (subscriber.pendingBytes > REPLAY_BYTES) {
                // The client is too far behind to replay faithfully; the panel gets one
                // `resync` and refetches instead of a backlog nobody can use.
                subscriber.pending.length = 0;
                subscriber.pendingBytes = 0;
                subscriber.overflowed = true;
            }
            else {
                subscriber.pending.push(frame);
            }
            return;
        }
        if (!safeWrite(subscriber.socket, frame)) {
            // A refused frame is not lost: it heads the queue `drain` flushes.
            subscriber.blocked = true;
            subscriber.pendingBytes += frame.length;
            subscriber.pending.push(frame);
        }
    }
    flush(id) {
        const subscriber = this.subscribers.get(id);
        if (subscriber === undefined)
            return;
        if (subscriber.overflowed) {
            // One resync closes the gap the dropped frames left behind; it is sent as
            // soon as the socket accepts bytes, ahead of anything still queued.
            if (!safeWrite(subscriber.socket, `data: ${JSON.stringify({ kind: "resync" })}\n\n`)) {
                subscriber.blocked = true;
                return;
            }
            subscriber.overflowed = false;
        }
        subscriber.blocked = false;
        const pending = subscriber.pending.splice(0);
        subscriber.pendingBytes = 0;
        for (const frame of pending) {
            if (subscriber.blocked || !safeWrite(subscriber.socket, frame)) {
                subscriber.blocked = true;
                subscriber.pendingBytes += frame.length;
                subscriber.pending.push(frame);
            }
        }
        this.settle();
    }
    /**
     * Run one heartbeat only while a socket refuses bytes, and only then: an idle
     * channel costs no timer, and a stuck subscriber is eventually collected.
     */
    settle() {
        let blocked = false;
        for (const [id, subscriber] of [...this.subscribers]) {
            if (subscriber.socket.writableEnded)
                this.detach(id);
            else if (subscriber.blocked)
                blocked = true;
        }
        if (!blocked || this.subscribers.size === 0) {
            if (this.heartbeat !== null)
                clearInterval(this.heartbeat);
            this.heartbeat = null;
            return;
        }
        this.heartbeat ??= setInterval(() => {
            for (const [id, subscriber] of [...this.subscribers]) {
                if (subscriber.socket.writableEnded)
                    this.detach(id);
            }
        }, HEARTBEAT_MS);
        this.heartbeat.unref?.();
    }
    idOf(target) {
        for (const [id, subscriber] of this.subscribers)
            if (subscriber === target)
                return id;
        return -1;
    }
}
function safeWrite(socket, chunk) {
    try {
        return socket.write(chunk);
    }
    catch {
        return false;
    }
}
function refuse(socket) {
    safeWrite(socket, REFUSAL);
    try {
        socket.destroy();
    }
    catch {
        // Already gone.
    }
}
//# sourceMappingURL=panel-events.js.map