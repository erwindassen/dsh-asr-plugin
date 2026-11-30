import { isValidElement, useEffect, type ReactNode } from "react";
import { expect, it, vi } from "vitest";

// The view is invoked as a plain function here, so stateful hooks need stubs.
vi.mock("react", async importOriginal => ({
  ...await importOriginal<typeof import("react")>(),
  useCallback: (callback: unknown) => callback,
  useEffect: vi.fn(),
  useRef: (value: unknown) => ({ current: value }),
  useState: (value: unknown) => [value, vi.fn()],
}));

vi.mock("@deepseek-ai/dsh-client-ui-primitives", () => ({
  Button: () => null, Tooltip: () => null, StateDot: () => null,
  IconWarningOutlineRegular: () => null, IconRefreshOutlineRegular: () => null,
}));
const layoutState = vi.hoisted(() => ({ expanded: true }));
vi.mock("../../src/client/hosted-panel-layout.js", () => ({
  useHostedPanelLayout: () => ({ expanded: layoutState.expanded, style: undefined,
    toggle: vi.fn(), reset: vi.fn() }),
}));

import { RecordingPanelView } from "../../src/client/RecordingPanelView.js";
import { en, zh } from "../../src/client/meeting-reference-locales.js";

const deviceProps = {
  devices: null,
  refreshDevices: vi.fn(),
  selectDevice: vi.fn(),
  selectedDevices: { mic: "", system: "" },
};


function alertText(node: ReactNode): ReactNode {
  if (Array.isArray(node)) return node.map(alertText).find(value => value !== undefined);
  if (!isValidElement<{ role?: string; children?: ReactNode }>(node)) return undefined;
  return node.props.role === "alert" ? node.props.children : alertText(node.props.children);
}

/** The host element that hides the body when the panel is collapsed. */
function collapsedBody(node: ReactNode):
{ hidden?: unknown; children?: ReactNode; [attribute: string]: unknown } | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = collapsedBody(child);
      if (found !== undefined) return found;
    }
    return undefined;
  }
  if (!isValidElement<{ hidden?: unknown; children?: ReactNode; [attribute: string]: unknown }>(node)) return undefined;
  if (node.props.hidden !== undefined) return node.props;
  return collapsedBody(node.props.children);
}

function renderedText(node: ReactNode): string {
  if (Array.isArray(node)) return node.map(renderedText).join(" ");
  if (typeof node === "string") return node;
  if (!isValidElement<{ children?: ReactNode }>(node)) return "";
  if (typeof node.type === "function") {
    const component = node.type as (props: unknown) => ReactNode;
    return renderedText(component(node.props));
  }
  return renderedText(node.props.children);
}

it.each([zh, en])("renders actionable no-signal copy without asserting permission denial", locale => {
  const result = RecordingPanelView({ hasRecordingHistory: false, failure: "SYSTEM_AUDIO_NO_SIGNAL",
    join: vi.fn(), pending: false, pendingAction: null, preview: [], run: vi.fn(), view: null,
    translate: key => locale[key], ...deviceProps });
  expect(alertText(result)).not.toBe("SYSTEM_AUDIO_NO_SIGNAL");
  expect(alertText(result)).toContain(locale === zh ? "播放" : "playback");
  expect(alertText(result)).toContain(locale === zh ? "系统设置" : "System Settings");
});


it.each([zh, en])("shows both track problems instead of hiding system recovery behind a mic failure", locale => {
  const result = RecordingPanelView({ hasRecordingHistory: false, failure: "MICROPHONE_PERMISSION_DENIED",
    join: vi.fn(), pending: false, pendingAction: null, preview: [], run: vi.fn(),
    view: { draftRevision: 0, draftStale: false, errorCode: null, finalizationMs: null, jobId: "job", pausedMs: 0,
      latestAudioAtMs: null, latestDraftAtMs: null, meetingId: "meeting",
      mic: { state: "failed", requested: true, errorCode: "MICROPHONE_PERMISSION_DENIED" },
      system: { state: "on", requested: true, errorCode: "SYSTEM_AUDIO_NO_SIGNAL" }, phase: "recording",
      recordingEndedAtMs: null, recordingElapsedMs: 27_000, recordingStartedAtMs: 0,
      durationMs: null, resultStatus: null, transcriptVersion: null },
    translate: key => locale[key], ...deviceProps });
  const text = JSON.stringify(alertText(result));
  expect(text).toContain(locale["panel.micDenied"]);
  expect(text).toContain(locale["panel.systemNoSignal"]);
  expect(renderedText(result)).toContain(locale["panel.waitingForSound"]);
});

it.each([zh, en])("uses user language for model, worker and unknown errors", locale => {
  for (const code of ["MODEL_NOT_READY", "WORKER_PROTOCOL_ERROR", "HELPER_READY_TIMEOUT", "SOME_NEW_ERROR"]) {
    const result = RecordingPanelView({ hasRecordingHistory: false, failure: code,
      join: vi.fn(), pending: false, pendingAction: null, preview: [], run: vi.fn(), view: null,
      translate: key => locale[key], ...deviceProps });
    expect(alertText(result)).not.toContain(code);
    expect(alertText(result)).toMatch(locale === zh ? /模型|组件|重试/ : /models|component|retry/i);
  }
});

it.each([zh, en])("separates stopping capture from final transcript processing", locale => {
  const props = { hasRecordingHistory: false, failure: null, join: vi.fn(), pending: true,
    pendingAction: "stop" as const, preview: [], run: vi.fn(), translate: (key: keyof typeof zh) => locale[key],
    devices: null, refreshDevices: vi.fn(), selectDevice: vi.fn(), selectedDevices: { mic: "", system: "" } };
  const recording = { draftRevision: 0, draftStale: false, errorCode: null, finalizationMs: null, jobId: "job", pausedMs: 0,
    latestAudioAtMs: null, latestDraftAtMs: null, meetingId: "meeting", mic: { state: "on" as const, requested: true, errorCode: null },
    system: { state: "on" as const, requested: true, errorCode: null }, phase: "finalizing" as const,
    recordingEndedAtMs: null, recordingElapsedMs: 100, recordingStartedAtMs: 1,
    durationMs: null, resultStatus: null, transcriptVersion: null };
  expect(renderedText(RecordingPanelView({ ...props, view: recording })))
    .toContain(locale === zh ? "正在停止录音" : "Stopping recording");
  expect(renderedText(RecordingPanelView({ ...props, view: { ...recording, recordingEndedAtMs: 101 } })))
    .toContain(locale === zh ? "正在整理转写" : "Preparing transcript");
});

it("hides the body instead of unmounting it when collapsed, so panel state survives", () => {
  const props = { hasRecordingHistory: false, failure: null, join: vi.fn(), pending: false,
    pendingAction: null, preview: [], run: vi.fn(), view: null, translate: (key: keyof typeof zh) => zh[key],
    devices: null, refreshDevices: vi.fn(), selectDevice: vi.fn(), selectedDevices: { mic: "", system: "" } };
  layoutState.expanded = false;
  try {
    const hidden = collapsedBody(RecordingPanelView(props));
    if (hidden === undefined) throw new Error("the body wrapper is missing");
    expect(hidden.hidden).toBe(true);
    // The body is still rendered while hidden: collapsing hides it, never drops it.
    expect(hidden.children).toBeTruthy();
    // ...but it leaves the accessibility tree and the tab order with it.
    expect(hidden["aria-hidden"]).toBe(true);
  } finally { layoutState.expanded = true; }
});

it("keeps a collapsed body out of reach of assistive technology", () => {
  const props = { hasRecordingHistory: false, failure: null, join: vi.fn(), pending: false,
    pendingAction: null, preview: [], run: vi.fn(), view: null, translate: (key: keyof typeof zh) => zh[key],
    devices: null, refreshDevices: vi.fn(), selectDevice: vi.fn(), selectedDevices: { mic: "", system: "" } };
  layoutState.expanded = false;
  const collapsed = collapsedBody(RecordingPanelView(props));
  layoutState.expanded = true;
  const expanded = collapsedBody(RecordingPanelView(props));
  try {
    expect(collapsed?.["aria-hidden"]).toBe(true);
    // Expanded, the body is announced again rather than left permanently hidden.
    expect(expanded?.["aria-hidden"]).toBeUndefined();
    expect(expanded?.hidden).toBe(false);
  } finally { layoutState.expanded = true; }
});

it("prepares models only when expanded and cancels the wait on unmount", async () => {
  const prepare = vi.fn(async (_signal: AbortSignal) => {});
  const props = { hasRecordingHistory: false, failure: null, join: vi.fn(), pending: false,
    pendingAction: null, preview: [], run: vi.fn(), view: null, translate: (key: keyof typeof zh) => zh[key], prepare,
    devices: null, refreshDevices: vi.fn(), selectDevice: vi.fn(), selectedDevices: { mic: "", system: "" } };
  vi.mocked(useEffect).mockClear();
  layoutState.expanded = false;
  try {
    RecordingPanelView(props);
    expect(vi.mocked(useEffect).mock.calls[0]![0]()).toBeUndefined();
    expect(prepare).not.toHaveBeenCalled();
    vi.mocked(useEffect).mockClear();
    layoutState.expanded = true;
    RecordingPanelView(props);
    const cleanup = vi.mocked(useEffect).mock.calls[0]![0]();
    const signal = prepare.mock.calls[0]![0];
    expect(signal.aborted).toBe(false);
    if (typeof cleanup !== "function") throw new Error("missing cleanup");
    cleanup();
    expect(signal.aborted).toBe(true);
  } finally { layoutState.expanded = true; }
});

/** Every host element whose props carry a tooltip label, in render order. */
function tooltipLabels(node: ReactNode, found: string[] = []): string[] {
  if (Array.isArray(node)) {
    for (const child of node) tooltipLabels(child, found);
    return found;
  }
  if (!isValidElement<{ children?: ReactNode; [attribute: string]: unknown }>(node)) return found;
  const label = node.props.label;
  if (typeof label === "string" && label.startsWith("panel.")) found.push(label);
  tooltipLabels(node.props.children, found);
  return found;
}

const storedProps = (transcript: unknown, exportTranscript = vi.fn(async () => undefined)) => ({
  ...deviceProps,
  exportTranscript,
  hasRecordingHistory: false,
  join: vi.fn(),
  pending: false,
  pendingAction: null,
  preview: [],
  run: vi.fn(),
  stored: {
    entries: [], loading: false, error: false, selected: null, transcript,
    transcriptLoading: false, transcriptError: null, audioFailure: null, freedBytes: null,
    select: vi.fn(), clear: vi.fn(), reload: vi.fn(), openAudio: vi.fn(async () => undefined),
    deleteAudio: vi.fn(async () => undefined), deleteMeeting: vi.fn(async () => undefined),
    meetingFailure: null, clearedFailure: vi.fn(),
  },
  translate: (key: string) => key,
  view: null,
});

it("offers the save dialog for a stored meeting even though no live view exists", () => {
  const labels = tooltipLabels(RecordingPanelView(storedProps({
    meeting_id: "m-1", title: "T", transcript_version: 2, duration_ms: 1_000, started_at: null,
    audio: { present: false, size_bytes: 0, removable: false },
    ingestion: { state: "idle", transcript_version: null, error_code: null, started_at_ms: null, finished_at_ms: null },
    segments: [],
  }) as never));
  // One label for saving, whatever the meeting: the copy no longer names a folder.
  expect(labels).toContain("panel.exportHint");
  expect(en["panel.exportHint"]).toBe("Save transcript markdown");
});
