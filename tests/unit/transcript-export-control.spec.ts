import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import type { MeetingRecord } from "../../src/storage/types.js";
import type { ExportCommittedTranscriptInput, TranscriptExportReceipt } from "../../src/transcript-projection/transcript-projection.js";
import { PickerError } from "../../src/transcripts/directory-picker.js";
import type { SaveFilePicker, SaveFilePickerRequest } from "../../src/transcripts/save-file-picker.js";
import { createTranscriptExportControl } from "../../src/transcripts/transcript-export-control.js";

const MEETING_ID = "a4f7e766-928b-4a96-87d7-f81921fddd1c";
const meeting: MeetingRecord = {
  activeRunId: null, committedStatus: "completed", createdAtMs: Date.parse("2026-11-12T18:09:34.151Z"),
  durationMs: 67_745, engineFingerprint: "b".repeat(64), errorCode: null, errorStage: null,
  audioDeletedAtMs: null,
  meetingId: MEETING_ID, origin: "recording", recordingEndedAtMs: null, recordingStartedAtMs: null,
  resultReason: null, runIdentity: null, runKind: null, sourceFormat: "wav", sourceName: "audio.wav",
  sourceSha256: null, sourceSizeBytes: null, status: "completed", title: "Weekly sync",
  transcriptIdentity: null, transcriptVersion: 1, updatedAtMs: 0,
} as unknown as MeetingRecord;

interface Harness {
  readonly exported: ExportCommittedTranscriptInput[];
  readonly labelLookups: string[];
  readonly source: {
    exportTranscript(input: ExportCommittedTranscriptInput): Promise<TranscriptExportReceipt>;
    getCommittedSpeakerLabels(meetingId: string): readonly string[];
    getMeetingRecord(meetingId: string): MeetingRecord;
  };
}

function harness(labels: readonly string[] = ["Speaker A", "UNKNOWN"]): Harness {
  const exported: ExportCommittedTranscriptInput[] = [];
  const labelLookups: string[] = [];
  return {
    exported,
    labelLookups,
    source: {
      async exportTranscript(input) {
        exported.push(input);
        const body = "# Meeting transcript\n";
        await writeFile(input.outputPath, body, "utf8");
        return {
          bytes: Buffer.byteLength(body), durationMs: 1, format: input.format, meetingId: input.meetingId,
          outputPath: input.outputPath, overwritten: true, segmentCount: 3, sha256: "c".repeat(64),
          transcriptVersion: 1,
        };
      },
      getCommittedSpeakerLabels(meetingId) {
        labelLookups.push(meetingId);
        return labels;
      },
      getMeetingRecord(meetingId) {
        if (meetingId !== MEETING_ID) throw Object.assign(new Error("missing"), { code: "MEETING_NOT_FOUND" });
        return meeting;
      },
    },
  };
}

/** Save dialog double that records every request it is asked to show. */
function picker(result: string | null): SaveFilePicker & { readonly requests: SaveFilePickerRequest[] } {
  const requests: SaveFilePickerRequest[] = [];
  return {
    requests,
    async chooseDestination(request) {
      requests.push(request);
      return result;
    },
  };
}

function failingPicker(error: unknown): SaveFilePicker {
  return {
    async chooseDestination() {
      throw error;
    },
  };
}

const roots: string[] = [];

async function folder(): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), "dsh-asr-transcripts-"));
  roots.push(path);
  return path;
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((path) => rm(path, { force: true, recursive: true })));
});

describe("transcript export control", () => {
  const save = (overrides: Partial<Parameters<ReturnType<typeof createTranscriptExportControl>["exportTranscript"]>[0]> = {}) => ({
    includeSpeakers: true,
    includeTimestamps: true,
    meetingId: MEETING_ID,
    ...overrides,
  });

  it("saves one Markdown file at the name the dialog returns", async () => {
    const directory = await folder();
    const target = join(directory, "my-notes.md");
    const test = harness();
    const dialog = picker(target);
    const control = createTranscriptExportControl({
      meeting: test.source, picker: dialog, pickerPrompt: () => "Save the transcript",
    });
    const outcome = await control.exportTranscript(save());
    expect(outcome.outputPath).toBe(target);
    expect(outcome.format).toBe("md");
    expect(outcome.segmentCount).toBe(3);
    expect(test.exported[0]).toMatchObject({
      format: "md", includeSpeakers: true, includeTimestamps: true, meetingId: MEETING_ID, outputPath: target,
    });
    // Saving never overwrites: an existing file is the user's decision to revisit.
    expect(test.exported[0]?.overwrite).toBe(false);
    expect(await readFile(target, "utf8")).toContain("# Meeting transcript");
  });

  it("proposes a stamped Markdown name in one dialog and completes a missing extension", async () => {
    const directory = await folder();
    const test = harness();
    const dialog = picker(join(directory, "weekly"));
    const control = createTranscriptExportControl({
      meeting: test.source,
      picker: dialog,
      pickerPrompt: () => "Save the transcript",
      defaultDirectory: () => "/Users/someone/Documents",
    });
    await control.exportTranscript(save());
    expect(dialog.requests).toHaveLength(1);
    expect(dialog.requests[0]).toMatchObject({
      defaultName: "weekly-sync-2026-11-12t18-09-34z.md",
      defaultDirectory: "/Users/someone/Documents",
      prompt: "Save the transcript",
    });
    expect(test.exported[0]?.outputPath).toBe(join(directory, "weekly.md"));
  });

  it("never writes a second file when the dialog already names a .md", async () => {
    const directory = await folder();
    const test = harness();
    const control = createTranscriptExportControl({
      meeting: test.source, picker: picker(join(directory, "notes.MD")), pickerPrompt: () => "Save",
    });
    const outcome = await control.exportTranscript(save());
    expect(outcome.outputPath).toBe(join(directory, "notes.MD.md"));
    expect(await readdir(directory)).toEqual(["notes.MD.md"]);
  });

  it("maps a cancelled dialog to CANCELLED_BY_USER without writing", async () => {
    const test = harness();
    const control = createTranscriptExportControl({
      meeting: test.source, picker: picker(null), pickerPrompt: () => "Save",
    });
    await expect(control.exportTranscript(save())).rejects.toMatchObject({ code: "CANCELLED_BY_USER" });
    expect(test.exported).toHaveLength(0);
  });

  it("maps a dialog failure to EXPORT_PICKER_FAILED and a timeout to CANCELLED_BY_USER", async () => {
    const failed = createTranscriptExportControl({
      meeting: harness().source,
      picker: failingPicker(new PickerError("failed", "osascript exploded")),
      pickerPrompt: () => "Save",
    });
    await expect(failed.exportTranscript(save())).rejects.toMatchObject({ code: "EXPORT_PICKER_FAILED" });
    const timedOut = createTranscriptExportControl({
      meeting: harness().source,
      picker: failingPicker(new PickerError("timeout")),
      pickerPrompt: () => "Save",
    });
    await expect(timedOut.exportTranscript(save())).rejects.toMatchObject({ code: "EXPORT_PICKER_FAILED" });
  });

  it("refuses a meeting without a committed transcript before showing the dialog", async () => {
    const test = harness();
    const dialog = picker("/tmp/never.md");
    const empty = createTranscriptExportControl({
      meeting: {
        ...test.source,
        getMeetingRecord: () => ({ ...meeting, committedStatus: null }),
      },
      picker: dialog,
      pickerPrompt: () => "Save",
    });
    await expect(empty.exportTranscript(save())).rejects.toMatchObject({ code: "TRANSCRIPT_NOT_COMMITTED" });
    const idle = createTranscriptExportControl({
      meeting: {
        ...test.source,
        getMeetingRecord: () => ({ ...meeting, committedStatus: "empty" }),
      },
      picker: dialog,
      pickerPrompt: () => "Save",
    });
    await expect(idle.exportTranscript(save())).rejects.toMatchObject({ code: "TRANSCRIPT_EMPTY" });
    expect(dialog.requests).toHaveLength(0);
    expect(test.exported).toHaveLength(0);
  });

  it("surfaces an unknown meeting as the repository error", async () => {
    const test = harness();
    const control = createTranscriptExportControl({
      meeting: test.source, picker: picker("/tmp/never.md"), pickerPrompt: () => "Save",
    });
    await expect(control.exportTranscript(save({
      meetingId: "11111111-1111-4111-8111-111111111111",
    }))).rejects.toMatchObject({ code: "MEETING_NOT_FOUND" });
  });

  it("rejects an unknown speaker label before opening the dialog", async () => {
    const test = harness();
    const dialog = picker("/tmp/never.md");
    const control = createTranscriptExportControl({
      meeting: test.source, picker: dialog, pickerPrompt: () => "Save",
    });
    await expect(control.exportTranscript(save({ speakerNames: { "Speaker B": "Bob" } })))
      .rejects.toMatchObject({ code: "EXPORT_SPEAKER_UNKNOWN", message: expect.stringContaining("Speaker B") });
    expect(dialog.requests).toHaveLength(0);
    expect(test.exported).toHaveLength(0);
  });

  it("rejects a speaker name that is not canonical", async () => {
    const directory = await folder();
    const test = harness();
    const control = createTranscriptExportControl({
      meeting: test.source, picker: picker(join(directory, "x.md")), pickerPrompt: () => "Save",
    });
    await expect(control.exportTranscript(save({ speakerNames: { "Speaker A": " Alice" } })))
      .rejects.toMatchObject({ code: "EXPORT_SPEAKER_INVALID", message: expect.stringContaining("Speaker A") });
    expect(test.exported).toHaveLength(0);
    expect(await readdir(directory)).toEqual([]);
  });

  it("rejects two labels that resolve to one speaker name", async () => {
    const directory = await folder();
    const test = harness();
    const control = createTranscriptExportControl({
      meeting: test.source, picker: picker(join(directory, "x.md")), pickerPrompt: () => "Save",
    });
    await expect(control.exportTranscript(save({ speakerNames: { "Speaker A": "Alice", UNKNOWN: "Alice" } })))
      .rejects.toMatchObject({ code: "EXPORT_SPEAKER_DUPLICATE", message: expect.stringContaining("Alice") });
    expect(test.exported).toHaveLength(0);
    expect(await readdir(directory)).toEqual([]);
  });

  it("passes only the assigned names onward and leaves identity maps empty", async () => {
    const directory = await folder();
    const test = harness();
    const control = createTranscriptExportControl({
      meeting: test.source, picker: picker(join(directory, "a.md")), pickerPrompt: () => "Save",
    });
    await control.exportTranscript(save({ speakerNames: { "Speaker A": "Alice", UNKNOWN: "UNKNOWN" } }));
    expect(test.exported[0]?.speakerNames).toEqual({ "Speaker A": "Alice" });
    expect(test.labelLookups).toEqual([MEETING_ID]);
    await control.exportTranscript(save({ speakerNames: { "Speaker A": "Speaker A" } }));
    expect(test.exported[1]?.speakerNames).toEqual({});
  });

  it("does not read labels when no speaker names are requested", async () => {
    const directory = await folder();
    const test = harness();
    const control = createTranscriptExportControl({
      meeting: test.source, picker: picker(join(directory, "b.md")), pickerPrompt: () => "Save",
    });
    await control.exportTranscript(save());
    expect(test.labelLookups).toEqual([]);
    expect(test.exported[0]?.speakerNames).toBeUndefined();
  });

  it("opens the dialog without a location when the suggested folder is blank", async () => {
    const directory = await folder();
    const test = harness();
    const dialog = picker(join(directory, "c.md"));
    const control = createTranscriptExportControl({
      meeting: test.source, picker: dialog, pickerPrompt: () => "Save", defaultDirectory: () => "   ",
    });
    await control.exportTranscript(save());
    expect(dialog.requests[0]?.defaultDirectory).toBeUndefined();
  });
});
