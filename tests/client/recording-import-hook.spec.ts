import { expect, it, vi } from "vitest";

// React is stubbed so the hook can be driven as a plain function; the panel
// import is neutralised so the module graph stays out of the DOM runtime.
vi.mock("react", async importOriginal => ({
  ...await importOriginal<typeof import("react")>(),
  useCallback: (callback: unknown) => callback,
}));

vi.mock("../../src/client/RecordingPanelView.js", () => ({ RecordingPanelView: () => null }));

import { useAudioImport } from "../../src/client/RecordingPanel.js";

type Options = Parameters<typeof useAudioImport>[0];

const imported = {
  outcome: "imported" as const, meetingId: "11111111-1111-4111-8111-111111111111",
  jobId: "job-1", status: "processing" as const,
};

function options(importAudio: () => Promise<unknown>) {
  const reloadMeetings = vi.fn();
  const setError = vi.fn();
  const setImportPending = vi.fn();
  return {
    reloadMeetings, setError, setImportPending,
    handle: {
      client: { importAudio } as unknown as Options["client"],
      mounted: { current: true },
      reloadMeetings,
      setError,
      setImportPending,
    } satisfies Options,
  };
}

it("reloads the stored-meetings list as soon as an import commits", async () => {
  const importAudio = vi.fn(async () => imported);
  const { handle, reloadMeetings, setError, setImportPending } = options(importAudio);

  await useAudioImport(handle)();

  expect(importAudio).toHaveBeenCalledTimes(1);
  // The new meeting must be visible now, not on the next meetings/changed event.
  expect(reloadMeetings).toHaveBeenCalledTimes(1);
  expect(setError).toHaveBeenCalledWith(null);
  expect(setImportPending.mock.calls).toEqual([[true], [false]]);
});

it("stays silent when the picker is dismissed", async () => {
  const importAudio = vi.fn(async () => ({ outcome: "cancelled", meetingId: null, jobId: null, status: null }));
  const { handle, reloadMeetings, setError, setImportPending } = options(importAudio);

  await useAudioImport(handle)();

  expect(setError).toHaveBeenCalledTimes(1);
  expect(setError).toHaveBeenCalledWith(null);
  expect(reloadMeetings).not.toHaveBeenCalled();
  expect(setImportPending).toHaveBeenLastCalledWith(false);
});

it("surfaces a failed import through the panel error channel and reloads nothing", async () => {
  const importAudio = vi.fn(async () => { throw new Error("IMPORT_PICKER_UNAVAILABLE"); });
  const { handle, reloadMeetings, setError, setImportPending } = options(importAudio);

  await useAudioImport(handle)();

  expect(setError).toHaveBeenLastCalledWith("IMPORT_PICKER_UNAVAILABLE");
  expect(reloadMeetings).not.toHaveBeenCalled();
  expect(setImportPending).toHaveBeenLastCalledWith(false);
});

it("drops the result of an import that settles after the panel unmounted", async () => {
  const importAudio = vi.fn(async () => imported);
  const { handle, reloadMeetings, setError, setImportPending } = options(importAudio);
  // The hook receives a mutable ref, so unmounting is flipping it mid-call.
  const mounted = handle.mounted as { current: boolean };

  const pending = useAudioImport(handle)();
  mounted.current = false;
  await pending;

  expect(reloadMeetings).not.toHaveBeenCalled();
  // The only error write is the clearing one made before the call.
  expect(setError.mock.calls).toEqual([[null]]);
  expect(setImportPending).toHaveBeenLastCalledWith(true);
});
