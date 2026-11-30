import { describe, expect, it } from "vitest";

import type { SubprocessCollectedOutputs, SubprocessHandle, SubprocessOutcome, SubprocessSpawnSpec } from "@deepseek-ai/dsh-subprocess";
import { PickerError } from "../../src/transcripts/directory-picker.js";
import {
  buildFilePickerScript, classifyFilePickerFailure, createMacFilePicker,
} from "../../src/transcripts/file-picker.js";

function collected(text: string) {
  return { readFrom: () => ({ bytes: Buffer.byteLength(text), text }) };
}

function fake(options: { stdout?: string; stderr?: string; exitCode?: number; timeout?: boolean }) {
  const specs: SubprocessSpawnSpec[] = [];
  return {
    specs,
    chooseFile: createMacFilePicker({
      subprocess: {
        spawn(spec) {
          specs.push(spec);
          const outcome: SubprocessOutcome = { exitCode: options.exitCode ?? 0, signal: null };
          return {
            collected: {
              stdout: collected(options.stdout ?? ""), stderr: collected(options.stderr ?? ""),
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

describe("macOS audio file picker", () => {
  it("builds one -e body around an on run argv handler that only offers audio types", () => {
    const script = buildFilePickerScript();
    expect(script.split("\n")[0]).toBe("on run argv");
    expect(script.endsWith("end run")).toBe(true);
    expect(script).toContain("choose file with prompt dialogPrompt of type {\"public.audio\"}");
    // Cancelling is re-raised as the bare user-cancel code the caller classifies.
    expect(script).toContain("if errorNumber is -128 then error number -128");
    expect(script).toContain("error number -1728");
  });

  it("escapes the prompt instead of letting it break the script", () => {
    expect(buildFilePickerScript('Pick "one"')).toContain("set dialogPrompt to \"Pick \\\"one\\\"\"");
  });

  it("separates a cancelled dialog from a real AppleScript failure", () => {
    expect(classifyFilePickerFailure("363:380: execution error: User canceled. (-128)").cancelled).toBe(true);
    expect(classifyFilePickerFailure("execution error: User cancelled (-128)").cancelled).toBe(true);
    expect(classifyFilePickerFailure("execution error: Can't get POSIX file. (-1728)").cancelled).toBe(false);
  });

  it("passes the script as a single -e body with the directory as argv", async () => {
    const test = fake({ stdout: "/Users/erwindassen/a.wav\n" });
    await test.chooseFile({ defaultDirectory: "/Users/erwindassen" });
    const argv = test.specs[0]?.argv ?? [];
    expect(argv.slice(0, 3)).toEqual(["/usr/bin/osascript", "-e", buildFilePickerScript()]);
    expect(argv).toHaveLength(4);
    expect(argv[3]).toBe("/Users/erwindassen");
    expect(argv).not.toContain("--");
  });

  it("returns the chosen file", async () => {
    const test = fake({ stdout: "/Users/erwindassen/会议 录音.m4a\n" });
    await expect(test.chooseFile({ defaultDirectory: "/Users/erwindassen" }))
      .resolves.toBe("/Users/erwindassen/会议 录音.m4a");
  });

  it("resolves null when the dialog is cancelled", async () => {
    const test = fake({ exitCode: 1, stderr: "execution error: User canceled. (-128)" });
    await expect(test.chooseFile({ defaultDirectory: "/" })).resolves.toBeNull();
  });

  it("fails when osascript errors for another reason", async () => {
    const test = fake({ exitCode: 1, stderr: "execution error: Can't get POSIX file. (-1728)" });
    await expect(test.chooseFile({ defaultDirectory: "/" })).rejects.toBeInstanceOf(PickerError);
  });

  it("fails when a zero exit carries no absolute path", async () => {
    const test = fake({ stdout: "" });
    await expect(test.chooseFile({ defaultDirectory: "/" })).rejects.toMatchObject({ kind: "failed" });
  });

  it("reports a timeout when the dialog never returns", async () => {
    const test = fake({ timeout: true, stdout: "/tmp/a.wav" });
    await expect(test.chooseFile({ defaultDirectory: "/" })).rejects.toMatchObject({ kind: "timeout" });
  });

  it("reports cancellation rather than a timeout when the signal aborts", async () => {
    const test = fake({ timeout: true });
    const controller = new AbortController();
    controller.abort();
    await expect(test.chooseFile({ defaultDirectory: "/", signal: controller.signal }))
      .rejects.toMatchObject({ kind: "cancelled" });
  });
});
