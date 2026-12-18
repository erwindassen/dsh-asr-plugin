import { createHash } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import { isAbsolute, join, resolve, sep } from "node:path";
import type { SubprocessHandle, SubprocessSpawnSpec } from "@deepseek-ai/dsh-subprocess";

/**
 * Minimal subprocess port so probes and the locale service can be exercised
 * without a real host. The plugin injects the DSH `subprocess` service.
 */
export interface AppleSpeechSubprocess {
  spawn(spec: SubprocessSpawnSpec): SubprocessHandle;
}

export type AppleSpeechUnavailableReason =
  | "ADDON_HASH_MISMATCH"
  | "ADDON_MISSING"
  | "ADDON_SIZE_MISMATCH"
  | "ADDON_UNPINNED"
  | "DESCRIPTOR_INVALID"
  | "DESCRIPTOR_MISSING"
  | "LOCALE_CLI_ABORTED"
  | "LOCALE_CLI_FAILED"
  | "LOCALE_CLI_HASH_MISMATCH"
  | "LOCALE_CLI_INVALID_OUTPUT"
  | "LOCALE_CLI_MISSING"
  | "LOCALE_CLI_SIZE_MISMATCH"
  | "LOCALE_CLI_TIMEOUT"
  | "LOCALE_CLI_UNPINNED"
  | "OS_UNSUPPORTED"
  | "PROBE_ABORTED"
  | "PROBE_FAILED";

export type AppleSpeechRuntimeErrorCode = AppleSpeechUnavailableReason | "LOCALE_CLI_ABORTED";

export class AppleSpeechRuntimeError extends Error {
  constructor(readonly code: AppleSpeechRuntimeErrorCode, message?: string, options?: ErrorOptions) {
    super(message ?? `Apple Speech runtime is unavailable (${code})`, options);
    this.name = "AppleSpeechRuntimeError";
  }
}

/** Either artifact pinned by the runtime descriptor. */
export interface AppleSpeechArtifactInventory {
  readonly path: string;
  readonly sha256: string;
  readonly bytes: number;
}

/**
 * Contents of `dist/assets/apple-speech.json`. Built native artifacts are
 * pinned here instead of in the model manifest or supply chain.
 */
export interface AppleSpeechDescriptor {
  readonly schemaVersion: 1;
  readonly apiVersion: number;
  readonly minimumMacOS: string;
  readonly addon: AppleSpeechArtifactInventory;
  readonly localeCli: AppleSpeechArtifactInventory;
}

export interface AppleSpeechProbeResult {
  readonly available: boolean;
  readonly reason?: AppleSpeechUnavailableReason;
  readonly osVersion: string | null;
  readonly osBuild: string | null;
  readonly supported: readonly string[];
  readonly installed: readonly string[];
  readonly addonSha256: string | null;
}

export interface AppleSpeechProbeRequest {
  /** Ignore a cached result and run the probe again. */
  readonly refresh?: boolean;
  readonly signal?: AbortSignal;
}

export interface AppleSpeechProbeSource {
  probe(request?: AppleSpeechProbeRequest): Promise<AppleSpeechProbeResult>;
}

export interface AppleSpeechRuntimeProbe extends AppleSpeechProbeSource {
  /** Drop the cached result; the next probe runs fresh. */
  invalidate(): void;
}

export interface AppleSpeechProbeOptions {
  readonly subprocess: AppleSpeechSubprocess;
  /** Directory containing `dist/assets/apple-speech.json` and the pinned artifacts. */
  readonly packageRoot: string;
  readonly descriptorPath?: string;
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
  readonly maxOutputBytes?: number;
}

export interface AppleSpeechRuntimeProbeOptions extends AppleSpeechProbeOptions {
  readonly cacheTtlMs?: number;
}

export interface AppleLocaleCliOptions {
  readonly subprocess: AppleSpeechSubprocess;
  readonly packageRoot: string;
  readonly descriptorPath?: string;
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
  readonly maxOutputBytes?: number;
  /**
   * Receives newly captured stdout text while the CLI runs. Throws
   * `LOCALE_CLI_INVALID_OUTPUT` if the collected buffer lost bytes before a
   * consumer could observe the complete JSON-lines stream.
   */
  readonly onStdout?: (chunk: string) => void;
  /** How often captured stdout is handed to `onStdout` while the CLI runs. */
  readonly progressPollMs?: number;
}

export interface AppleLocaleCliResult {
  readonly exitCode: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly descriptor: AppleSpeechDescriptor;
  readonly localeCliPath: string;
}

export interface AppleLocaleInventory {
  readonly osVersion: string;
  readonly osBuild: string;
  readonly supported: readonly string[];
  readonly installed: readonly string[];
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

function record(value: unknown, reason: AppleSpeechRuntimeErrorCode): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new AppleSpeechRuntimeError(reason);
  }
  return value as Record<string, unknown>;
}

export function defaultAppleSpeechDescriptorPath(packageRoot: string): string {
  return join(resolve(packageRoot), "dist", "assets", "apple-speech.json");
}

function validRelativeArtifactPath(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0 || value.length > 512) return false;
  if (isAbsolute(value) || value.includes("\0") || value.includes("\\")) return false;
  return !value.split("/").some((segment) => segment === "" || segment === "." || segment === "..");
}

function parseArtifact(value: unknown): AppleSpeechArtifactInventory {
  const item = record(value, "DESCRIPTOR_INVALID");
  const { path, sha256, bytes } = item;
  if (!validRelativeArtifactPath(path) || typeof sha256 !== "string" || sha256.length > 128 ||
    !Number.isSafeInteger(bytes) || (bytes as number) < 0) {
    throw new AppleSpeechRuntimeError("DESCRIPTOR_INVALID");
  }
  const expectedBytes = bytes as number;
  if (sha256.length === 0) throw new AppleSpeechRuntimeError("DESCRIPTOR_INVALID");
  return { path, sha256: sha256.toLowerCase(), bytes: expectedBytes };
}

/** Validates the additive descriptor; placeholders are classified later by `verifyArtifact`. */
export function parseAppleSpeechDescriptor(value: unknown): AppleSpeechDescriptor {
  const item = record(value, "DESCRIPTOR_INVALID");
  if (item.schemaVersion !== 1 || !Number.isSafeInteger(item.apiVersion) || (item.apiVersion as number) < 1 ||
    typeof item.minimumMacOS !== "string" || !VERSION_PATTERN.test(item.minimumMacOS)) {
    throw new AppleSpeechRuntimeError("DESCRIPTOR_INVALID");
  }
  return Object.freeze({
    schemaVersion: 1,
    apiVersion: item.apiVersion as number,
    minimumMacOS: item.minimumMacOS,
    addon: parseArtifact(item.addon),
    localeCli: parseArtifact(item.localeCli),
  });
}

export async function readAppleSpeechDescriptor(descriptorPath: string): Promise<AppleSpeechDescriptor> {
  let raw: string;
  try {
    raw = await readFile(descriptorPath, "utf8");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") throw new AppleSpeechRuntimeError("DESCRIPTOR_MISSING", undefined, { cause: error });
    throw new AppleSpeechRuntimeError("DESCRIPTOR_INVALID", undefined, { cause: error });
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new AppleSpeechRuntimeError("DESCRIPTOR_INVALID", undefined, { cause: error });
  }
  return parseAppleSpeechDescriptor(parsed);
}

function artifactPath(packageRoot: string, relativePath: string): string {
  const root = resolve(packageRoot);
  const target = resolve(root, relativePath);
  if (target === root || !target.startsWith(`${root}${sep}`)) {
    throw new AppleSpeechRuntimeError("DESCRIPTOR_INVALID");
  }
  return target;
}

interface ArtifactReasonCodes {
  readonly missing: AppleSpeechRuntimeErrorCode;
  readonly unpinned: AppleSpeechRuntimeErrorCode;
  readonly size: AppleSpeechRuntimeErrorCode;
  readonly hash: AppleSpeechRuntimeErrorCode;
}

async function verifyArtifact(
  packageRoot: string,
  artifact: AppleSpeechArtifactInventory,
  codes: ArtifactReasonCodes,
): Promise<{ readonly path: string; readonly sha256: string }> {
  if (!HASH_PATTERN.test(artifact.sha256)) throw new AppleSpeechRuntimeError(codes.unpinned);
  const path = artifactPath(packageRoot, artifact.path);
  let info;
  try {
    info = await lstat(path);
  } catch (error) {
    throw new AppleSpeechRuntimeError(codes.missing, undefined, { cause: error });
  }
  if (!info.isFile()) throw new AppleSpeechRuntimeError(codes.missing);
  if (info.size !== artifact.bytes) throw new AppleSpeechRuntimeError(codes.size);
  let bytes: Buffer;
  try {
    bytes = await readFile(path);
  } catch (error) {
    throw new AppleSpeechRuntimeError(codes.missing, undefined, { cause: error });
  }
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  if (sha256 !== artifact.sha256) throw new AppleSpeechRuntimeError(codes.hash);
  return { path, sha256 };
}

const ADDON_CODES: ArtifactReasonCodes = {
  missing: "ADDON_MISSING",
  unpinned: "ADDON_UNPINNED",
  size: "ADDON_SIZE_MISMATCH",
  hash: "ADDON_HASH_MISMATCH",
};

const LOCALE_CLI_CODES: ArtifactReasonCodes = {
  missing: "LOCALE_CLI_MISSING",
  unpinned: "LOCALE_CLI_UNPINNED",
  size: "LOCALE_CLI_SIZE_MISMATCH",
  hash: "LOCALE_CLI_HASH_MISMATCH",
};

function boundedTimeout(timeoutMs: number | undefined): number {
  if (timeoutMs === undefined) return DEFAULT_TIMEOUT_MS;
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
export async function runAppleLocaleCli(
  args: readonly string[],
  options: AppleLocaleCliOptions,
): Promise<AppleLocaleCliResult> {
  const descriptor = await readAppleSpeechDescriptor(
    options.descriptorPath ?? defaultAppleSpeechDescriptorPath(options.packageRoot));
  const cli = await verifyArtifact(options.packageRoot, descriptor.localeCli, LOCALE_CLI_CODES);
  const timeoutMs = boundedTimeout(options.timeoutMs);
  const maxOutputBytes = options.maxOutputBytes !== undefined && Number.isSafeInteger(options.maxOutputBytes) &&
    options.maxOutputBytes > 0 && options.maxOutputBytes <= 1024 * 1024
    ? options.maxOutputBytes : DEFAULT_MAX_OUTPUT_BYTES;
  if (options.signal?.aborted) throw new AppleSpeechRuntimeError("LOCALE_CLI_ABORTED");
  const bounded = AbortSignal.timeout(timeoutMs);
  const waitSignal = options.signal === undefined ? bounded : AbortSignal.any([bounded, options.signal]);
  let handle: SubprocessHandle;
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
  } catch (error) {
    throw new AppleSpeechRuntimeError("LOCALE_CLI_FAILED", undefined, { cause: error });
  }
  let exited = false;
  let pollTimer: ReturnType<typeof setInterval> | undefined;
  let stdoutOffset = 0;
  let stdoutLossy = false;
  const onStdout = options.onStdout;
  const drainStdout = (): void => {
    if (onStdout === undefined) return;
    const reader = handle.collected.stdout;
    if (reader === undefined) return;
    const delta = reader.readFrom(stdoutOffset);
    stdoutOffset = delta.nextOffset;
    if (delta.lossy) { stdoutLossy = true; return; }
    if (delta.text !== "") onStdout(delta.text);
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
    if (pollTimer !== undefined) { clearInterval(pollTimer); pollTimer = undefined; }
    drainStdout();
    if (stdoutLossy) throw new AppleSpeechRuntimeError("LOCALE_CLI_INVALID_OUTPUT");
    let outcome: Awaited<SubprocessHandle["done"]>;
    try {
      outcome = await handle.done;
    } catch (error) {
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
  } finally {
    if (pollTimer !== undefined) clearInterval(pollTimer);
    if (!exited) {
      await handle.waitForExit(AbortSignal.timeout(1_000)).catch(() => false);
      handle.terminate();
    }
  }
}

function parseLocaleId(value: unknown): string {
  if (typeof value !== "string" || value.length === 0 || value.length > 64 || !LOCALE_PATTERN.test(value)) {
    throw new AppleSpeechRuntimeError("LOCALE_CLI_INVALID_OUTPUT");
  }
  return value;
}

function localeList(value: unknown): readonly string[] {
  if (!Array.isArray(value) || value.length > MAX_LIST) throw new AppleSpeechRuntimeError("LOCALE_CLI_INVALID_OUTPUT");
  const seen = new Set<string>();
  const items: string[] = [];
  for (const entry of value) {
    const id = parseLocaleId(entry);
    if (seen.has(id)) throw new AppleSpeechRuntimeError("LOCALE_CLI_INVALID_OUTPUT");
    seen.add(id);
    items.push(id);
  }
  return Object.freeze(items);
}

/** Parses `dsh-asr-apple-locale locales --json`. Unknown or inconsistent shapes are rejected wholesale. */
export function parseAppleLocaleInventory(value: unknown): AppleLocaleInventory {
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
export function meetsMinimumMacOS(version: string, minimum: string): boolean {
  const left = version.split(".").map((part) => Number(part));
  const right = minimum.split(".").map((part) => Number(part));
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const a = left[index] ?? 0;
    const b = right[index] ?? 0;
    if (a !== b) return a > b;
  }
  return true;
}

function unavailable(
  reason: AppleSpeechUnavailableReason,
  overrides: Partial<AppleSpeechProbeResult> = {},
): AppleSpeechProbeResult {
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
export async function probeAppleSpeechRuntime(options: AppleSpeechProbeOptions): Promise<AppleSpeechProbeResult> {
  try {
    if (options.signal?.aborted) return unavailable("PROBE_ABORTED");
    const descriptor = await readAppleSpeechDescriptor(
      options.descriptorPath ?? defaultAppleSpeechDescriptorPath(options.packageRoot));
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
    if (result.exitCode !== 0 || result.signal !== null) return unavailable("LOCALE_CLI_FAILED");
    let parsed: unknown;
    try {
      parsed = JSON.parse(result.stdout);
    } catch {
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
  } catch (error) {
    if (error instanceof AppleSpeechRuntimeError) {
      const reason = error.code === "LOCALE_CLI_ABORTED" ? "PROBE_ABORTED" : error.code;
      return unavailable(reason as AppleSpeechUnavailableReason);
    }
    return unavailable("PROBE_FAILED");
  }
}

/**
 * Cached probe for settings reads, selector choices and worker launch. A
 * successful and a failed result are both cached for `cacheTtlMs`; callers
 * that just changed the installation pass `{refresh: true}` or `invalidate()`.
 */
export function createAppleSpeechRuntimeProbe(
  options: AppleSpeechRuntimeProbeOptions,
): AppleSpeechRuntimeProbe {
  const ttl = options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
  if (!Number.isFinite(ttl) || ttl < 0) throw new RangeError("Invalid Apple Speech probe cache TTL");
  let cached: { readonly value: AppleSpeechProbeResult; readonly at: number } | undefined;
  let pending: Promise<AppleSpeechProbeResult> | undefined;
  return {
    probe(request?: AppleSpeechProbeRequest): Promise<AppleSpeechProbeResult> {
      const refresh = request?.refresh === true;
      if (!refresh && cached !== undefined && Date.now() - cached.at < ttl) {
        return Promise.resolve(cached.value);
      }
      if (!refresh && pending !== undefined) return pending;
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
        if (pending === run) pending = undefined;
      };
      run.then(clear, clear);
      return run;
    },
    invalidate(): void {
      cached = undefined;
    },
  };
}
