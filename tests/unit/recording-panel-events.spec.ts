import { describe, expect, it, vi } from "vitest";

import {
  PANEL_EVENT_CHANNEL_PATH,
  PanelEventHub,
  type PanelEventSocket,
  type PanelEventUpgrade,
} from "../../src/recording/panel-events.js";
import type { RecordingEventRpc } from "../../src/recording/rpc-contract.js";

/** A socket that records what the hub writes and lets a test refuse bytes. */
function socket(options: { readonly accept?: () => boolean } = {}) {
  const listeners = new Map<string, (() => void)[]>();
  const state = { written: [] as string[], closed: 0, ended: false, accept: options.accept ?? (() => true) };
  const target: PanelEventSocket = {
    write(chunk: string) {
      if (!state.accept()) return false;
      state.written.push(chunk);
      return true;
    },
    destroy() { state.closed += 1; state.ended = true; },
    on(event, listener) {
      listeners.set(event, [...(listeners.get(event) ?? []), listener]);
      return target;
    },
    off(event, listener) {
      listeners.set(event, (listeners.get(event) ?? []).filter(entry => entry !== listener));
      return target;
    },
    get writableEnded() { return state.ended; },
  };
  return {
    target,
    state,
    /** Fire a socket event the way the carrier would. */
    fire: (event: string) => { for (const listener of listeners.get(event) ?? []) listener(); },
    /** Pretend the kernel buffer drained. */
    drain: () => { state.accept = () => true; for (const listener of listeners.get("drain") ?? []) listener(); },
    refuse: () => { state.accept = () => false; },
  };
}

function upgrade(target: PanelEventSocket, url = PANEL_EVENT_CHANNEL_PATH, headers: Record<string, string> = {}) {
  return { request: { method: "GET", url, headers }, socket: target, head: Buffer.alloc(0) } as unknown as PanelEventUpgrade;
}

/** Read the event frames the hub wrote after the HTTP response head. */
function frames(written: readonly string[]): string[] {
  const body = written.join("").split("\r\n\r\n").slice(1).join("");
  return body.split("\n\n").filter(frame => frame.includes("data: "));
}

const changed: RecordingEventRpc = {
  kind: "meetings/changed",
  reason: "transcribed",
  meeting_id: "11111111-1111-4111-8111-111111111111",
};

describe("panel event channel", () => {
  it("opens the stream and pushes one short envelope per change", () => {
    const hub = new PanelEventHub();
    const client = socket();
    const detach = hub.accept(upgrade(client.target));
    expect(detach).not.toBeNull();
    expect(client.state.written[0]).toContain("HTTP/1.1 200 OK");
    expect(client.state.written[0]).toContain("content-type: text/event-stream");

    hub.publish(changed);
    const [frame] = frames(client.state.written);
    expect(frame).toBe(`id: 1\ndata: ${JSON.stringify(changed)}`);
    // The row itself never travels: only what changed and which meeting.
    expect(frame).not.toContain("segments");
    detach?.();
    expect(hub.subscriberCount).toBe(0);
  });

  it("keeps the webserver free when a client refuses bytes", () => {
    const hub = new PanelEventHub();
    const slow = socket();
    const healthy = socket();
    hub.accept(upgrade(slow.target));
    hub.accept(upgrade(healthy.target));
    slow.refuse();

    for (let index = 0; index < 50; index++) hub.publish({ kind: "recording/changed", meeting_id: null });

    // The healthy subscriber still received every event...
    expect(frames(healthy.state.written)).toHaveLength(50);
    // ...while the slow one received what it accepted and buffered the rest.
    expect(frames(slow.state.written).length).toBeLessThan(50);
    expect(hub.subscriberCount).toBe(2);

    slow.drain();
    // The buffered events arrive, but overflowed history collapses into one
    // resync frame rather than an unbounded queue.
    const recoveredText = frames(slow.state.written).filter(frame => !frame.includes("resync"));
    expect(recoveredText.length).toBeGreaterThan(0);
    expect(frames(slow.state.written).length).toBeLessThanOrEqual(50);
    hub.close();
  });

  it("replaces a lost replay window with one resync instead of the missed events", () => {
    const hub = new PanelEventHub();
    const slow = socket();
    const detach = hub.accept(upgrade(slow.target));
    slow.refuse();
    // Enough framed envelopes to pass the 64 KiB replay window while the client
    // refuses bytes, so the backlog cannot be kept faithfully.
    for (let index = 0; index < 700; index++) {
      hub.publish({ kind: "meetings/changed", reason: "created", meeting_id: "22222222-2222-4222-8222-222222222222" });
    }
    slow.drain();
    const delivered = frames(slow.state.written);
    expect(delivered[0]).toContain(JSON.stringify({ kind: "resync" }));
    // Whatever still fits after the resync is delivered in order, without a gap.
    expect(delivered.at(-1)).toContain('"meetings/changed"');
    // The panel refetches once instead of replaying a long backlog.
    expect(delivered.length).toBeLessThan(700);
    detach?.();
  });

  it("replays only the frames a reconnecting client missed", () => {
    const hub = new PanelEventHub();
    hub.publish({ kind: "recording/changed", meeting_id: null });
    const reconnecting = socket();
    hub.accept(upgrade(reconnecting.target, PANEL_EVENT_CHANNEL_PATH, { "last-event-id": "0" }));
    hub.publish(changed);
    const delivered = frames(reconnecting.state.written);
    expect(delivered).toHaveLength(2);
    expect(delivered[0]).toContain('"recording/changed"');
    expect(delivered[1]).toContain('"transcribed"');
    hub.close();
  });

  it("refuses an upgrade for another path instead of hanging the client", () => {
    const hub = new PanelEventHub();
    const client = socket();
    expect(hub.accept(upgrade(client.target, "/dsh-asr-recording/state"))).toBeNull();
    expect(client.state.written[0]).toContain("426");
    expect(client.state.closed).toBe(1);
  });

  it("detaches a subscriber whose socket closed so it is not written again", () => {
    const hub = new PanelEventHub();
    const client = socket();
    hub.accept(upgrade(client.target));
    client.fire("close");
    expect(hub.subscriberCount).toBe(0);
    const before = client.state.written.length;
    hub.publish(changed);
    expect(client.state.written).toHaveLength(before);
  });

  it("caps subscribers so one hostile client cannot exhaust the host", () => {
    const hub = new PanelEventHub();
    const accepted = [];
    for (let index = 0; index < 20; index++) accepted.push(hub.accept(upgrade(socket().target)));
    expect(accepted.filter(entry => entry !== null)).toHaveLength(16);
    expect(hub.subscriberCount).toBe(16);
    hub.close();
    expect(hub.subscriberCount).toBe(0);
  });

  it("survives a socket that throws while being written", () => {
    const hub = new PanelEventHub();
    const client = socket();
    const detach = hub.accept(upgrade(client.target));
    client.target.write = vi.fn(() => { throw new Error("EPIPE"); }) as unknown as PanelEventSocket["write"];
    expect(() => hub.publish(changed)).not.toThrow();
    detach?.();
  });

  it("counts frames so a client can tell a gap from silence", () => {
    const hub = new PanelEventHub();
    expect(hub.lastSequence).toBe(0);
    hub.publish(changed);
    hub.publish({ kind: "resync" });
    expect(hub.lastSequence).toBe(2);
  });
});
