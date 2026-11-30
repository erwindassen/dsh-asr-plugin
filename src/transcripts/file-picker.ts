import type { SubprocessHandle, SubprocessSpawnSpec } from "@deepseek-ai/dsh-subprocess";

import { PickerError } from "./directory-picker.js";

const OSASCRIPT = "/usr/bin/osascript";
const MAX_OUTPUT_BYTES = 4_096;
const DEFAULT_TIMEOUT_MS = 600_000;
const DEFAULT_PROMPT = "选择要导入的音频文件";
/**
 * Every format the managed audio store accepts (wav, m4a, mp3) conforms to the
 * public `public.audio` uniform type, so one type keeps the dialog in step with
 * the store without naming Apple's private per-format identifiers.
 */
const AUDIO_TYPE = "public.audio";

/** Native open dialog used for audio import: one existing audio file. */
export interface FilePickerRequest {
  /** Canonical `/` for an absent directory: an omitted argv item is not the same as `/`. */
  readonly defaultDirectory: string;
  readonly signal?: AbortSignal;
}

/** Resolves the absolute file the user picked, or null when the dialog was cancelled. */
export interface FilePicker {
  chooseFile(request: FilePickerRequest): Promise<string | null>;
}

export interface FilePickerSubprocess {
  spawn(spec: SubprocessSpawnSpec): SubprocessHandle;
}

function escapeAppleScript(text: string): string {
  return text.replace(/\\/gu, "\\\\").replace(/"/gu, "\\\"");
}

/**
 * AppleScript for the standard macOS open dialog. `choose file` is the sibling
 * of the folder chooser and, unlike `tell application "System Events"`, needs
 * no extra automation permission.
 *
 * The whole script is ONE `-e` body around an `on run argv` handler: osascript
 * reads `-e` lines after a `--` separator as script text, and it refuses a
 * script whose top-level run handler coexists with other top-level code, so
 * the dialog directory travels as the first argv item instead. Cancelling is
 * mapped to the bare `-128` that the caller classifies, and a missing pick
 * becomes `-1728` rather than an empty path.
 */
export function buildFilePickerScript(prompt: string = DEFAULT_PROMPT): string {
  return [
    "on run argv",
    `set dialogPrompt to "${escapeAppleScript(prompt)}"`,
    "if (count of argv) > 0 then",
    "\tset dialogDirectory to POSIX file (item 1 of argv)",
    "else",
    "\tset dialogDirectory to POSIX file \"/\"",
    "end if",
    "try",
    `\tset chosenFile to choose file with prompt dialogPrompt of type {"${AUDIO_TYPE}"}` +
      " default location dialogDirectory",
    "on error errorNumber number errorNumber",
    "\tif errorNumber is -128 then error number -128",
    "\terror number -1728",
    "end try",
    "return POSIX path of chosenFile",
    "end run",
  ].join("\n");
}

export interface FilePickerFailure {
  readonly cancelled: boolean;
  readonly reason: string;
}

/** Same split as the folder chooser: `(-128)` is the user, anything else is a failure. */
export function classifyFilePickerFailure(stderr: string): FilePickerFailure {
  const reason = stderr.trim().slice(0, 512);
  return { cancelled: /\(-128\)|User canceled|User cancelled/iu.test(reason), reason };
}

export interface MacFilePickerOptions {
  readonly subprocess: FilePickerSubprocess;
  readonly timeoutMs?: number;
}

/** Cancelling resolves null; it never surfaces as a `PickerError`. */
export function createMacFilePicker(
  options: MacFilePickerOptions,
): (request: FilePickerRequest) => Promise<string | null> {
  return async function chooseFile(request) {
    const bounds: AbortSignal[] = [AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS)];
    if (request.signal !== undefined) bounds.push(request.signal);
    const bounded = AbortSignal.any(bounds);
    const handle = options.subprocess.spawn({
      argv: [OSASCRIPT, "-e", buildFilePickerScript(), request.defaultDirectory],
      cwd: "/",
      stdio: {
        stdin: "ignore",
        stdout: { maxBytes: MAX_OUTPUT_BYTES },
        stderr: { maxBytes: MAX_OUTPUT_BYTES },
      },
      graceMs: 1_000,
    });
    try {
      if (!await handle.waitForExit(bounded)) {
        throw new PickerError(request.signal?.aborted === true ? "cancelled" : "timeout");
      }
      const outcome = await handle.done;
      const stdout = handle.collected.stdout?.readFrom(0).text.trim() ?? "";
      const stderr = handle.collected.stderr?.readFrom(0).text ?? "";
      if (outcome.exitCode === 0) {
        if (!stdout.startsWith("/")) throw new PickerError("failed", stdout);
        return stdout;
      }
      const failure = classifyFilePickerFailure(stderr);
      if (failure.cancelled) return null;
      throw new PickerError("failed", failure.reason);
    } finally {
      await handle.waitForExit(AbortSignal.timeout(5_000)).catch(() => false);
      handle.terminate();
    }
  };
}
