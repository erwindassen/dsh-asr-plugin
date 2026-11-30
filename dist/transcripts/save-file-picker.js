import { PickerError } from "./directory-picker.js";
const OSASCRIPT = "/usr/bin/osascript";
const MAX_OUTPUT_BYTES = 4_096;
const DEFAULT_TIMEOUT_MS = 600_000;
function escapeAppleScript(text) {
    return text.replace(/\\/gu, "\\\\").replace(/"/gu, "\\\"");
}
/**
 * AppleScript for the standard macOS save dialog. `choose file name` is the
 * sibling of the folder chooser and, unlike `tell application "System Events"`,
 * needs no extra automation permission. The dialog's own extension handling is
 * disabled so the name that reaches the host is exactly the one the user sees.
 */
export function buildSaveFilePickerScript(defaultName, prompt, defaultDirectory) {
    const location = defaultDirectory === undefined
        ? ""
        : ` default location (POSIX file "${escapeAppleScript(defaultDirectory)}")`;
    const lines = [
        "activate",
        `set chosenFile to choose file name with prompt "${escapeAppleScript(prompt)}"` +
            ` default name "${escapeAppleScript(defaultName)}"${location}`,
        "POSIX path of chosenFile",
    ];
    return lines.flatMap((line) => ["-e", line]);
}
/** Same split as the folder chooser: `(-128)` is the user, anything else is a failure. */
export function classifySaveFilePickerFailure(stderr) {
    const reason = stderr.trim().slice(0, 512);
    return { cancelled: /\(-128\)|User canceled|User cancelled/iu.test(reason), reason };
}
export function createMacSaveFilePicker(options) {
    return {
        async chooseDestination(request) {
            const bounds = [AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS)];
            if (request.signal !== undefined)
                bounds.push(request.signal);
            const bounded = AbortSignal.any(bounds);
            const handle = options.subprocess.spawn({
                argv: [
                    OSASCRIPT,
                    ...buildSaveFilePickerScript(request.defaultName, request.prompt, request.defaultDirectory),
                ],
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
                    if (!stdout.startsWith("/"))
                        throw new PickerError("failed", stdout);
                    return stdout;
                }
                const failure = classifySaveFilePickerFailure(stderr);
                if (failure.cancelled)
                    return null;
                throw new PickerError("failed", failure.reason);
            }
            finally {
                await handle.waitForExit(AbortSignal.timeout(5_000)).catch(() => false);
                handle.terminate();
            }
        },
    };
}
//# sourceMappingURL=save-file-picker.js.map