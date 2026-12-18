import { createHash } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import { isAbsolute, join, resolve, sep } from "node:path";
export class AppleSpeechRuntimeError extends Error {
    code;
    constructor(code, message, options) {
        super(message ?? `Apple Speech runtime is unavailable (${code})`, options);
        this.code = code;
        this.name = "AppleSpeechRuntimeError";
    }
}
const HASH_PATTERN = /^[0-9a-f]{64}$/u;
const VERSION_PATTERN = /^\d+(?:\.\d+){1,2}$/u;
const LOCALE_PATTERN = /^[A-Za-z]{2,3}(?:[-_][A-Za-z0-9]{2,8})+$/u;
const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_OUTPUT_BYTES = 64 * 1_024;
const DEFAULT_PROGRESS_POLL_MS = 50;
const DEFAULT_CACHE_TTL_MS = 30_000;
const MAX_TEXT = 256;
const MAX_LIST = 256;
const MAX_TIMEOUT_MS = 30 * 60_000;
function record(value, reason) {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        throw new AppleSpeechRuntimeError(reason);
    }
    return value;
}
export function defaultAppleSpeechDescriptorPath(packageRoot) {
    return join(resolve(packageRoot), "dist", "assets", "apple-speech.json");
}
function validRelativeArtifactPath(value) {
    if (typeof value !== "string" || value.length === 0 || value.length > 512)
        return false;
    if (isAbsolute(value) || value.includes("\0") || value.includes("\\"))
        return false;
    return !value.split("/").some((segment) => segment === "" || segment === "." || segment === "..");
}
function parseArtifact(value) {
    const item = record(value, "DESCRIPTOR_INVALID");
    const { path, sha256, bytes } = item;
    if (!validRelativeArtifactPath(path) || typeof sha256 !== "string" || sha256.length > 128 ||
        !Number.isSafeInteger(bytes) || bytes < 0) {
        throw new AppleSpeechRuntimeError("DESCRIPTOR_INVALID");
    }
    const expectedBytes = bytes;
    if (sha256.length === 0)
        throw new AppleSpeechRuntimeError("DESCRIPTOR_INVALID");
    return { path, sha256: sha256.toLowerCase(), bytes: expectedBytes };
}
/** Validates the additive descriptor; placeholders are classified later by `verifyArtifact`. */
export function parseAppleSpeechDescriptor(value) {
    const item = record(value, "DESCRIPTOR_INVALID");
    if (item.schemaVersion !== 1 || !Number.isSafeInteger(item.apiVersion) || item.apiVersion < 1 ||
        typeof item.minimumMacOS !== "string" || !VERSION_PATTERN.test(item.minimumMacOS)) {
        throw new AppleSpeechRuntimeError("DESCRIPTOR_INVALID");
    }
    return Object.freeze({
        schemaVersion: 1,
        apiVersion: item.apiVersion,
        minimumMacOS: item.minimumMacOS,
        addon: parseArtifact(item.addon),
        localeCli: parseArtifact(item.localeCli),
    });
}
export async function readAppleSpeechDescriptor(descriptorPath) {
    let raw;
    try {
        raw = await readFile(descriptorPath, "utf8");
    }
    catch (error) {
        const code = error.code;
        if (code === "ENOENT" || code === "ENOTDIR")
            throw new AppleSpeechRuntimeError("DESCRIPTOR_MISSING", undefined, { cause: error });
        throw new AppleSpeechRuntimeError("DESCRIPTOR_INVALID", undefined, { cause: error });
    }
    let parsed;
    try {
        parsed = JSON.parse(raw);
    }
    catch (error) {
        throw new AppleSpeechRuntimeError("DESCRIPTOR_INVALID", undefined, { cause: error });
    }
    return parseAppleSpeechDescriptor(parsed);
}
function artifactPath(packageRoot, relativePath) {
    const root = resolve(packageRoot);
    const target = resolve(root, relativePath);
    if (target === root || !target.startsWith(`${root}${sep}`)) {
        throw new AppleSpeechRuntimeError("DESCRIPTOR_INVALID");
    }
    return target;
}
async function verifyArtifact(packageRoot, artifact, codes) {
    if (!HASH_PATTERN.test(artifact.sha256))
        throw new AppleSpeechRuntimeError(codes.unpinned);
    const path = artifactPath(packageRoot, artifact.path);
    let info;
    try {
        info = await lstat(path);
    }
    catch (error) {
        throw new AppleSpeechRuntimeError(codes.missing, undefined, { cause: error });
    }
    if (!info.isFile())
        throw new AppleSpeechRuntimeError(codes.missing);
    if (info.size !== artifact.bytes)
        throw new AppleSpeechRuntimeError(codes.size);
    let bytes;
    try {
        bytes = await readFile(path);
    }
    catch (error) {
        throw new AppleSpeechRuntimeError(codes.missing, undefined, { cause: error });
    }
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    if (sha256 !== artifact.sha256)
        throw new AppleSpeechRuntimeError(codes.hash);
    return { path, sha256 };
}
const ADDON_CODES = {
    missing: "ADDON_MISSING",
    unpinned: "ADDON_UNPINNED",
    size: "ADDON_SIZE_MISMATCH",
    hash: "ADDON_HASH_MISMATCH",
};
const LOCALE_CLI_CODES = {
    missing: "LOCALE_CLI_MISSING",
    unpinned: "LOCALE_CLI_UNPINNED",
    size: "LOCALE_CLI_SIZE_MISMATCH",
    hash: "LOCALE_CLI_HASH_MISMATCH",
};
function boundedTimeout(timeoutMs) {
    if (timeoutMs === undefined)
        return DEFAULT_TIMEOUT_MS;
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > MAX_TIMEOUT_MS) {
        throw new RangeError("Invalid Apple Speech subprocess timeout");
    }
    return timeoutMs;
}
/**
 * Spawns the pinned locale CLI through DSH's subprocess service. Reads the
 * descriptor and verifies the CLI digest before every invocation. Arguments
 * are passed as an argv array; no shell is involved.
 */
export async function runAppleLocaleCli(args, options) {
    const descriptor = await readAppleSpeechDescriptor(options.descriptorPath ?? defaultAppleSpeechDescriptorPath(options.packageRoot));
    const cli = await verifyArtifact(options.packageRoot, descriptor.localeCli, LOCALE_CLI_CODES);
    const timeoutMs = boundedTimeout(options.timeoutMs);
    const maxOutputBytes = options.maxOutputBytes !== undefined && Number.isSafeInteger(options.maxOutputBytes) &&
        options.maxOutputBytes > 0 && options.maxOutputBytes <= 1024 * 1024
        ? options.maxOutputBytes : DEFAULT_MAX_OUTPUT_BYTES;
    if (options.signal?.aborted)
        throw new AppleSpeechRuntimeError("LOCALE_CLI_ABORTED");
    const bounded = AbortSignal.timeout(timeoutMs);
    const waitSignal = options.signal === undefined ? bounded : AbortSignal.any([bounded, options.signal]);
    let handle;
    try {
        handle = options.subprocess.spawn({
            argv: [cli.path, ...args],
            cwd: resolve(options.packageRoot),
            stdio: {
                stdin: "ignore",
                stdout: { maxBytes: maxOutputBytes },
                stderr: { maxBytes: maxOutputBytes },
            },
            graceMs: 500,
        });
    }
    catch (error) {
        throw new AppleSpeechRuntimeError("LOCALE_CLI_FAILED", undefined, { cause: error });
    }
    let exited = false;
    let pollTimer;
    let stdoutOffset = 0;
    let stdoutLossy = false;
    const onStdout = options.onStdout;
    const drainStdout = () => {
        if (onStdout === undefined)
            return;
        const reader = handle.collected.stdout;
        if (reader === undefined)
            return;
        const delta = reader.readFrom(stdoutOffset);
        stdoutOffset = delta.nextOffset;
        if (delta.lossy) {
            stdoutLossy = true;
            return;
        }
        if (delta.text !== "")
            onStdout(delta.text);
    };
    try {
        if (onStdout !== undefined) {
            const interval = options.progressPollMs !== undefined && Number.isSafeInteger(options.progressPollMs) &&
                options.progressPollMs > 0 ? Math.min(options.progressPollMs, 60_000) : DEFAULT_PROGRESS_POLL_MS;
            pollTimer = setInterval(drainStdout, interval);
            pollTimer.unref?.();
        }
        if (!await handle.waitForExit(waitSignal)) {
            throw new AppleSpeechRuntimeError(options.signal?.aborted ? "LOCALE_CLI_ABORTED" : "LOCALE_CLI_TIMEOUT");
        }
        exited = true;
        if (pollTimer !== undefined) {
            clearInterval(pollTimer);
            pollTimer = undefined;
        }
        drainStdout();
        if (stdoutLossy)
            throw new AppleSpeechRuntimeError("LOCALE_CLI_INVALID_OUTPUT");
        let outcome;
        try {
            outcome = await handle.done;
        }
        catch (error) {
            throw new AppleSpeechRuntimeError("LOCALE_CLI_FAILED", undefined, { cause: error });
        }
        return {
            exitCode: outcome.exitCode,
            signal: outcome.signal,
            stdout: handle.collected.stdout?.readFrom(0).text ?? "",
            stderr: handle.collected.stderr?.readFrom(0).text ?? "",
            descriptor,
            localeCliPath: cli.path,
        };
    }
    finally {
        if (pollTimer !== undefined)
            clearInterval(pollTimer);
        if (!exited) {
            await handle.waitForExit(AbortSignal.timeout(1_000)).catch(() => false);
            handle.terminate();
        }
    }
}
function parseLocaleId(value) {
    if (typeof value !== "string" || value.length === 0 || value.length > 64 || !LOCALE_PATTERN.test(value)) {
        throw new AppleSpeechRuntimeError("LOCALE_CLI_INVALID_OUTPUT");
    }
    return value;
}
function localeList(value) {
    if (!Array.isArray(value) || value.length > MAX_LIST)
        throw new AppleSpeechRuntimeError("LOCALE_CLI_INVALID_OUTPUT");
    const seen = new Set();
    const items = [];
    for (const entry of value) {
        const id = parseLocaleId(entry);
        if (seen.has(id))
            throw new AppleSpeechRuntimeError("LOCALE_CLI_INVALID_OUTPUT");
        seen.add(id);
        items.push(id);
    }
    return Object.freeze(items);
}
/** Parses `dsh-asr-apple-locale locales --json`. Unknown or inconsistent shapes are rejected wholesale. */
export function parseAppleLocaleInventory(value) {
    const item = record(value, "LOCALE_CLI_INVALID_OUTPUT");
    if (typeof item.osVersion !== "string" || !VERSION_PATTERN.test(item.osVersion) ||
        typeof item.osBuild !== "string" || item.osBuild.length === 0 || item.osBuild.length > MAX_TEXT ||
        !Array.isArray(item.supported) || item.supported.length === 0) {
        throw new AppleSpeechRuntimeError("LOCALE_CLI_INVALID_OUTPUT");
    }
    const supported = localeList(item.supported);
    const installed = localeList(item.installed);
    const supportedSet = new Set(supported);
    if (installed.some((locale) => !supportedSet.has(locale))) {
        throw new AppleSpeechRuntimeError("LOCALE_CLI_INVALID_OUTPUT");
    }
    return Object.freeze({
        osVersion: item.osVersion,
        osBuild: item.osBuild,
        supported,
        installed,
    });
}
/** True when `version` is at least `minimum`. Versions are 2-3 numeric components. */
export function meetsMinimumMacOS(version, minimum) {
    const left = version.split(".").map((part) => Number(part));
    const right = minimum.split(".").map((part) => Number(part));
    const length = Math.max(left.length, right.length);
    for (let index = 0; index < length; index += 1) {
        const a = left[index] ?? 0;
        const b = right[index] ?? 0;
        if (a !== b)
            return a > b;
    }
    return true;
}
function unavailable(reason, overrides = {}) {
    return Object.freeze({
        available: false,
        reason,
        osVersion: null,
        osBuild: null,
        supported: Object.freeze([]),
        installed: Object.freeze([]),
        addonSha256: null,
        ...overrides,
    });
}
/**
 * One-shot Apple Speech runtime probe. Never throws for an ordinary
 * missing/unpinned/mismatched/incompatible installation: those are reported
 * as `{available: false, reason}` so settings reads stay total.
 */
export async function probeAppleSpeechRuntime(options) {
    try {
        if (options.signal?.aborted)
            return unavailable("PROBE_ABORTED");
        const descriptor = await readAppleSpeechDescriptor(options.descriptorPath ?? defaultAppleSpeechDescriptorPath(options.packageRoot));
        const addon = await verifyArtifact(options.packageRoot, descriptor.addon, ADDON_CODES);
        await verifyArtifact(options.packageRoot, descriptor.localeCli, LOCALE_CLI_CODES);
        const result = await runAppleLocaleCli(["locales", "--json"], {
            subprocess: options.subprocess,
            packageRoot: options.packageRoot,
            ...(options.descriptorPath === undefined ? {} : { descriptorPath: options.descriptorPath }),
            ...(options.signal === undefined ? {} : { signal: options.signal }),
            ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
            ...(options.maxOutputBytes === undefined ? {} : { maxOutputBytes: options.maxOutputBytes }),
        });
        if (result.exitCode !== 0 || result.signal !== null)
            return unavailable("LOCALE_CLI_FAILED");
        let parsed;
        try {
            parsed = JSON.parse(result.stdout);
        }
        catch {
            return unavailable("LOCALE_CLI_INVALID_OUTPUT");
        }
        const inventory = parseAppleLocaleInventory(parsed);
        if (!meetsMinimumMacOS(inventory.osVersion, descriptor.minimumMacOS)) {
            return unavailable("OS_UNSUPPORTED", {
                osVersion: inventory.osVersion,
                osBuild: inventory.osBuild,
                supported: inventory.supported,
                installed: inventory.installed,
                addonSha256: addon.sha256,
            });
        }
        return Object.freeze({
            available: true,
            osVersion: inventory.osVersion,
            osBuild: inventory.osBuild,
            supported: inventory.supported,
            installed: inventory.installed,
            addonSha256: addon.sha256,
        });
    }
    catch (error) {
        if (error instanceof AppleSpeechRuntimeError) {
            const reason = error.code === "LOCALE_CLI_ABORTED" ? "PROBE_ABORTED" : error.code;
            return unavailable(reason);
        }
        return unavailable("PROBE_FAILED");
    }
}
/**
 * Cached probe for settings reads, selector choices and worker launch. A
 * successful and a failed result are both cached for `cacheTtlMs`; callers
 * that just changed the installation pass `{refresh: true}` or `invalidate()`.
 */
export function createAppleSpeechRuntimeProbe(options) {
    const ttl = options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
    if (!Number.isFinite(ttl) || ttl < 0)
        throw new RangeError("Invalid Apple Speech probe cache TTL");
    let cached;
    let pending;
    return {
        probe(request) {
            const refresh = request?.refresh === true;
            if (!refresh && cached !== undefined && Date.now() - cached.at < ttl) {
                return Promise.resolve(cached.value);
            }
            if (!refresh && pending !== undefined)
                return pending;
            const run = probeAppleSpeechRuntime({
                subprocess: options.subprocess,
                packageRoot: options.packageRoot,
                ...(options.descriptorPath === undefined ? {} : { descriptorPath: options.descriptorPath }),
                ...(request?.signal === undefined ? {} : { signal: request.signal }),
                ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
                ...(options.maxOutputBytes === undefined ? {} : { maxOutputBytes: options.maxOutputBytes }),
            }).then((value) => {
                cached = { value, at: Date.now() };
                return value;
            });
            pending = run;
            const clear = () => {
                if (pending === run)
                    pending = undefined;
            };
            run.then(clear, clear);
            return run;
        },
        invalidate() {
            cached = undefined;
        },
    };
}
//# sourceMappingURL=runtime-descriptor.js.map