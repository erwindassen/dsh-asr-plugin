import { describe, expect, it } from "vitest";

import type {
  SubprocessCollectedOutputs,
  SubprocessHandle,
  SubprocessOutcome,
  SubprocessSpawnSpec,
} from "@deepseek-ai/dsh-subprocess";
import { PickerError } from "../../src/transcripts/directory-picker.js";
import {
  buildSaveFilePickerScript,
  classifySaveFilePickerFailure,
  createMacSaveFilePicker,
} from "../../src/transcripts/save-file-picker.js";

function collected(text: string, truncated = false) {
  return { readFrom: () => ({ bytes: Buffer.byteLength(text), text, truncated }) };
}

interface Fake {
  readonly specs: SubprocessSpawnSpec[];
  readonly picker: ReturnType<typeof createMacSaveFilePicker>;
}

function fake(options: {
  stdout?: string;
  stderr?: string;
  exitCode?: number;
  timeout?: boolean;
  abortOnSpawn?: AbortController;
}): Fake {
  const specs: SubprocessSpawnSpec[] = [];
  return {
    specs,
    picker: createMacSaveFilePicker({
      subprocess: {
        spawn(spec) {
          specs.push(spec);
          options.abortOnSpawn?.abort();
          const outcome: SubprocessOutcome = { exitCode: options.exitCode ?? 0, signal: null };
          return {
            collected: {
              stdout: collected(options.stdout ?? ""),
              stderr: collected(options.stderr ?? ""),
            } as unknown as SubprocessCollectedOutputs,
            done: Promise.resolve(outcome),
            terminate() {},
            async waitForExit() { return options.timeout !== true; },
          } as unknown as SubprocessHandle;
        },
      },
    }),
  };
}

describe("macOS transcript save dialog", () => {
  it("builds an AppleScript that activates and returns a POSIX path", () => {
    expect(buildSaveFilePickerScript("weekly-sync.md", "Save the transcript")).toEqual([
      "-e", "activate",
      "-e", "set chosenFile to choose file name with prompt \"Save the transcript\" default name \"weekly-sync.md\"",
      "-e", "POSIX path of chosenFile",
    ]);
  });

  it("escapes quotes and adds a default location", () => {
    const script = buildSaveFilePickerScript('save "me".md', 'Save "here"', "/Users/ex\\ample");
    expect(script[3]).toContain("default location (POSIX file \"/Users/ex\\\\ample\")");
    expect(script[3]).toContain("default name \"save \\\"me\\\".md\"");
    expect(script[3]).toContain("prompt \"Save \\\"here\\\"\"");
  });

  it("separates a cancelled dialog from a real AppleScript failure", () => {
    expect(classifySaveFilePickerFailure("execution error: User canceled. (-128)").cancelled).toBe(true);
    expect(classifySaveFilePickerFailure("execution error: User cancelled (-128)").cancelled).toBe(true);
    const failed = classifySaveFilePickerFailure("execution error: Can't get POSIX path. (-1728)");
    expect(failed.cancelled).toBe(false);
    expect(failed.reason).toContain("-1728");
  });

  it("returns the chosen file path", async () => {
    const test = fake({ stdout: "/Users/erwindassen/Documents/notes.md\n" });
    await expect(test.picker.chooseDestination({ defaultName: "notes.md", prompt: "Save" }))
      .resolves.toBe("/Users/erwindassen/Documents/notes.md");
    expect(test.specs[0]?.argv.slice(0, 2)).toEqual(["/usr/bin/osascript", "-e"]);
    expect(test.specs[0]?.cwd).toBe("/");
  });

  it("passes the requested name, prompt and starting folder to the dialog", async () => {
    const test = fake({ stdout: "/tmp/x.md" });
    await test.picker.chooseDestination({
      defaultDirectory: "/Users/erwindassen/Documents",
      defaultName: "weekly-sync-2026-11-12t18-09-34z.md",
      prompt: "Save the transcript",
    });
    const script = test.specs[0]?.argv.join(" ") ?? "";
    expect(script).toContain("default name \"weekly-sync-2026-11-12t18-09-34z.md\"");
    expect(script).toContain("default location (POSIX file \"/Users/erwindassen/Documents\")");
  });

  it("resolves null when the dialog is cancelled", async () => {
    const test = fake({ exitCode: 1, stderr: "execution error: User canceled. (-128)" });
    await expect(test.picker.chooseDestination({ defaultName: "a.md", prompt: "Save" })).resolves.toBeNull();
  });

  it("fails when osascript errors for another reason", async () => {
    const test = fake({ exitCode: 1, stderr: "execution error: something else (-1728)" });
    await expect(test.picker.chooseDestination({ defaultName: "a.md", prompt: "Save" }))
      .rejects.toBeInstanceOf(PickerError);
  });

  it("reports a timeout when the dialog never returns", async () => {
    const test = fake({ timeout: true, stdout: "/tmp/a.md" });
    await expect(test.picker.chooseDestination({ defaultName: "a.md", prompt: "Save" }))
      .rejects.toMatchObject({ kind: "timeout" });
  });

  it("reports cancellation when the caller aborts the dialog", async () => {
    const controller = new AbortController();
    const test = fake({ timeout: true, abortOnSpawn: controller });
    await expect(test.picker.chooseDestination({
      defaultName: "a.md", prompt: "Save", signal: controller.signal,
    })).rejects.toMatchObject({ kind: "cancelled" });
  });

  it("rejects output that is not an absolute path", async () => {
    const test = fake({ stdout: "notes.md" });
    await expect(test.picker.chooseDestination({ defaultName: "a.md", prompt: "Save" }))
      .rejects.toMatchObject({ kind: "failed" });
  });
});
