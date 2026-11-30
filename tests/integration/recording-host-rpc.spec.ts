import { JobId } from "@deepseek-ai/dsh-jobs";
import { afterEach, expect, it, vi } from "vitest";

import { PickerError } from "../../src/transcripts/directory-picker.js";
import {
  registerRecordingHostRpc,
  type RecordingRpcConnection,
} from "../../src/recording/host-rpc.js";
import { RECORDING_RPC_CHANNEL } from "../../src/recording/rpc-contract.js";
import {
  MEETING_ID,
  createMeetingApplicationHarness,
  asrResult,
  diarizationResult,
  immediateRunner,
  type MeetingApplicationHarness,
} from "../helpers/meeting-application-fixture.js";

const harnesses: MeetingApplicationHarness[] = [];
const PICKED = "/input/picked-interview.m4a";

afterEach(async () => {
  for (const value of harnesses.splice(0)) await value.dispose();
});

type Handler = Parameters<RecordingRpcConnection["rpc"]["handle"]>[1];

interface Registered {
  readonly handler: Handler;
  readonly signal: AbortSignal;
}

/** Registers the real handler once and returns it with a non-aborted signal. */
function serving(value: MeetingApplicationHarness, picker?: (signal?: AbortSignal) => Promise<string | null>): Registered {
  let handler: Handler | undefined;
  const wrapped: RecordingRpcConnection = {
    rpc: {
      handle: (channel, candidate, options) => {
        handler = candidate;
        expect(channel).toBe(RECORDING_RPC_CHANNEL);
        expect(options).toEqual({ authority: "loopback" });
        return async () => undefined;
      },
    },
  };
  // The positional list is long; only the trailing picker matters here, so the
  // earlier capabilities stay unset and the picker is passed by position.
  registerRecordingHostRpc(
    wrapped,
    value.application,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    picker,
  );
  if (handler === undefined) throw new Error("RPC handler missing");
  return { handler, signal: new AbortController().signal };
}

async function harness(): Promise<MeetingApplicationHarness> {
  const value = await createMeetingApplicationHarness({
    asr: immediateRunner(asrResult()),
    diarization: immediateRunner(diarizationResult()),
  });
  harnesses.push(value);
  return value;
}

it("imports the picked path and returns the started run ids", async () => {
  const value = await harness();
  const picker = vi.fn(async () => PICKED);
  const { handler, signal } = serving(value, picker);
  const startImport = vi.spyOn(value.application, "startImport");

  const result = await handler("meetings/import", {}, signal);
  expect(result).toMatchObject({
    ok: true,
    value: { outcome: "imported", meetingId: MEETING_ID, jobId: expect.any(String), status: "processing" },
  });
  const started = (result as { value: { jobId: string } }).value;

  expect(picker).toHaveBeenCalledTimes(1);
  expect(startImport).toHaveBeenCalledTimes(1);
  // The path never crosses the RPC boundary; the audio store proves which one ran.
  expect(value.audio.opened).toEqual([PICKED]);
  // A run that really started settles through the job registry.
  await value.context.jobs.wait(JobId(started.jobId), 2_000);
});

it("answers cancelled when the dialog is dismissed and starts nothing", async () => {
  const value = await harness();
  const { handler, signal } = serving(value, async () => null);
  const startImport = vi.spyOn(value.application, "startImport");

  await expect(handler("meetings/import", {}, signal)).resolves.toEqual({
    ok: true,
    value: { outcome: "cancelled", meetingId: null, jobId: null, status: null },
  });

  expect(startImport).not.toHaveBeenCalled();
  expect(value.audio.opened).toEqual([]);
});

it.each([
  ["timeout", "IMPORT_PICKER_FAILED"],
  ["failed", "IMPORT_PICKER_FAILED"],
  ["cancelled", "CANCELLED_BY_USER"],
] as const)("maps a %s picker failure to an RPC failure", async (kind, code) => {
  const value = await harness();
  const { handler, signal } = serving(value, async () => { throw new PickerError(kind); });
  const startImport = vi.spyOn(value.application, "startImport");

  await expect(handler("meetings/import", {}, signal)).resolves.toEqual({
    ok: false,
    error: { code: "internal", message: code, details: {} },
  });
  expect(startImport).not.toHaveBeenCalled();
});

it("rejects a picker that hands back a relative path without starting a run", async () => {
  const value = await harness();
  const { handler, signal } = serving(value, async () => "relative/interview.m4a");
  const startImport = vi.spyOn(value.application, "startImport");

  await expect(handler("meetings/import", {}, signal)).resolves.toMatchObject({ ok: false });
  expect(startImport).not.toHaveBeenCalled();
});

it("fails cleanly when no dialog capability is configured", async () => {
  const value = await harness();
  const { handler, signal } = serving(value);

  await expect(handler("meetings/import", {}, signal)).resolves.toMatchObject({ ok: false });
  expect(value.audio.opened).toEqual([]);
});

it.each([
  { path: PICKED },
  { unexpected: true },
  null,
  [],
  "payload",
])("rejects a non-empty payload %#", async (payload) => {
  const value = await harness();
  const picker = vi.fn(async () => PICKED);
  const { handler, signal } = serving(value, picker);

  await expect(handler("meetings/import", payload, signal)).resolves.toMatchObject({ ok: false });
  expect(picker).not.toHaveBeenCalled();
});
