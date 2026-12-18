import {
  APPLE_SPEECH_CLI_ERROR_CODES,
  APPLE_SPEECH_QUALIFIED_LOCALES,
  isQualifiedAppleSpeechLocale,
  type AppleSpeechCliErrorCode,
  type AppleSpeechInstallErrorCode,
  type AppleSpeechInstallProgress,
  type AppleSpeechInstallResult,
  type AppleSpeechLocaleEntry,
  type AppleSpeechLocaleStatus,
} from "./locale-contract.js";
import {
  AppleSpeechRuntimeError,
  runAppleLocaleCli,
  type AppleSpeechRuntimeErrorCode,
  type AppleSpeechRuntimeProbe,
  type AppleSpeechSubprocess,
  type AppleSpeechUnavailableReason,
} from "./runtime-descriptor.js";

const DEFAULT_INSTALL_TIMEOUT_MS = 30 * 60_000;

export type AppleSpeechLocaleServiceOptions = {
  readonly subprocess: AppleSpeechSubprocess;
  readonly packageRoot: string;
  readonly probe: AppleSpeechRuntimeProbe;
  readonly descriptorPath?: string;
  /** Timeout for one locale installation; discovery uses the probe timeout. */
  readonly timeoutMs?: number;
  readonly progressPollMs?: number;
};

export type AppleSpeechLocaleInstallOptions = {
  readonly signal?: AbortSignal;
  readonly onProgress?: (progress: AppleSpeechInstallProgress) => void;
};

/** A locale discovery or installation failure with a stable, localizable code. */
export class AppleSpeechLocaleError extends Error {
  readonly code: AppleSpeechInstallErrorCode;

  constructor(code: AppleSpeechInstallErrorCode, message: string = code, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "AppleSpeechLocaleError";
    this.code = code;
  }
}

function failureFrom(error: unknown, signal: AbortSignal | undefined): AppleSpeechLocaleError {
  if (error instanceof AppleSpeechLocaleError) return error;
  if (signal?.aborted === true) return new AppleSpeechLocaleError("INSTALL_ABORTED");
  if (error instanceof AppleSpeechRuntimeError) {
    const code: AppleSpeechRuntimeErrorCode = error.code;
    switch (code) {
      case "LOCALE_CLI_ABORTED": return new AppleSpeechLocaleError("INSTALL_ABORTED", code, { cause: error });
      case "LOCALE_CLI_TIMEOUT": return new AppleSpeechLocaleError("INSTALL_TIMEOUT", code, { cause: error });
      case "ADDON_HASH_MISMATCH":
      case "ADDON_MISSING":
      case "ADDON_SIZE_MISMATCH":
      case "ADDON_UNPINNED":
      case "DESCRIPTOR_INVALID":
      case "DESCRIPTOR_MISSING":
      case "LOCALE_CLI_HASH_MISMATCH":
      case "LOCALE_CLI_MISSING":
      case "LOCALE_CLI_SIZE_MISMATCH":
      case "LOCALE_CLI_UNPINNED":
        return new AppleSpeechLocaleError("RUNTIME_UNAVAILABLE", code, { cause: error });
      default:
        return new AppleSpeechLocaleError("INSTALL_FAILED", code, { cause: error });
    }
  }
  return new AppleSpeechLocaleError("INSTALL_FAILED", error instanceof Error ? error.message : String(error), { cause: error });
}

function unavailableCode(reason: AppleSpeechUnavailableReason | undefined): AppleSpeechInstallErrorCode {
  return reason === "OS_UNSUPPORTED" ? "UNSUPPORTED_OS" : "RUNTIME_UNAVAILABLE";
}

function isCliErrorCode(value: string): value is AppleSpeechCliErrorCode {
  return (APPLE_SPEECH_CLI_ERROR_CODES as readonly string[]).includes(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function fraction(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;
}

/**
 * Host-side Apple Speech locale discovery and on-demand installation. Only one
 * installation runs at a time; the current progress is visible through
 * `status()` while the installation is pending.
 */
export class AppleSpeechLocaleService {
  private readonly options: AppleSpeechLocaleServiceOptions;
  private active: AppleSpeechInstallProgress | null = null;
  private installing = false;

  constructor(options: AppleSpeechLocaleServiceOptions) {
    this.options = options;
  }

  async status(signal?: AbortSignal): Promise<AppleSpeechLocaleStatus> {
    const probe = await this.options.probe.probe(signal === undefined ? {} : { signal });
    const base = {
      available: probe.available,
      reason: probe.available ? null : probe.reason ?? "RUNTIME_UNAVAILABLE",
      osVersion: probe.osVersion,
      osBuild: probe.osBuild,
      install: this.active === null ? null : { ...this.active },
    };
    if (!probe.available) return { ...base, locales: [] };
    const supported = new Set(probe.supported);
    const installed = new Set(probe.installed);
    const locales: AppleSpeechLocaleEntry[] = APPLE_SPEECH_QUALIFIED_LOCALES
      .filter(identifier => supported.has(identifier))
      .map(identifier => ({ identifier, installed: installed.has(identifier), qualified: true }));
    return { ...base, locales };
  }

  async install(locale: string, options: AppleSpeechLocaleInstallOptions = {}): Promise<AppleSpeechInstallResult> {
    if (!isQualifiedAppleSpeechLocale(locale)) {
      throw new AppleSpeechLocaleError("LOCALE_NOT_ALLOWED", `Unsupported Apple Speech locale: ${locale}`);
    }
    if (options.signal?.aborted === true) throw new AppleSpeechLocaleError("INSTALL_ABORTED");
    if (this.installing) throw new AppleSpeechLocaleError("INSTALL_IN_PROGRESS");
    this.installing = true;
    const reportProgress = (fractionCompleted: number): void => {
      this.active = { locale, fractionCompleted };
      options.onProgress?.({ locale, fractionCompleted });
    };
    let reported = 0;
    try {
      const probe = await this.options.probe.probe(options.signal === undefined ? { refresh: true } : { refresh: true, signal: options.signal });
      if (!probe.available) {
        const reason = probe.reason ?? "RUNTIME_UNAVAILABLE";
        throw new AppleSpeechLocaleError(unavailableCode(probe.reason), reason);
      }
      if (probe.installed.includes(locale)) return { locale, installed: true };
      if (!probe.supported.includes(locale)) {
        throw new AppleSpeechLocaleError("LOCALE_UNAVAILABLE", `Apple Speech locale is not available: ${locale}`);
      }
      reportProgress(0);

      let parseFailed = false;
      let completed = false;
      let cliError: AppleSpeechLocaleError | null = null;
      let pending = "";
      const handleLine = (line: string): void => {
        const trimmed = line.trim();
        if (trimmed === "") return;
        let parsed: unknown;
        try { parsed = JSON.parse(trimmed); } catch { parseFailed = true; return; }
        if (!isRecord(parsed) || typeof parsed.event !== "string") { parseFailed = true; return; }
        if (parsed.locale !== locale) { parseFailed = true; return; }
        if (parsed.event === "progress") {
          if (!fraction(parsed.fractionCompleted)) { parseFailed = true; return; }
          if (parsed.fractionCompleted > reported) {
            reported = parsed.fractionCompleted;
            reportProgress(reported);
          }
          return;
        }
        if (parsed.event === "complete") {
          if (parsed.fractionCompleted !== 1 || parsed.installed !== true) { parseFailed = true; return; }
          completed = true;
          if (reported < 1) { reported = 1; reportProgress(1); }
          return;
        }
        if (parsed.event === "error") {
          if (typeof parsed.code !== "string" || !isCliErrorCode(parsed.code) || typeof parsed.message !== "string") {
            parseFailed = true;
            return;
          }
          cliError ??= new AppleSpeechLocaleError(parsed.code, parsed.message);
          return;
        }
        parseFailed = true;
      };
      const onStdout = (chunk: string): void => {
        pending += chunk;
        let newline = pending.indexOf("\n");
        while (newline !== -1) {
          handleLine(pending.slice(0, newline));
          pending = pending.slice(newline + 1);
          newline = pending.indexOf("\n");
        }
      };

      const result = await runAppleLocaleCli(["install", locale, "--json"], {
        subprocess: this.options.subprocess,
        packageRoot: this.options.packageRoot,
        ...(this.options.descriptorPath === undefined ? {} : { descriptorPath: this.options.descriptorPath }),
        ...(options.signal === undefined ? {} : { signal: options.signal }),
        timeoutMs: this.options.timeoutMs ?? DEFAULT_INSTALL_TIMEOUT_MS,
        onStdout,
        ...(this.options.progressPollMs === undefined ? {} : { progressPollMs: this.options.progressPollMs }),
      });
      handleLine(pending);
      pending = "";
      if (cliError !== null) throw cliError;
      if (parseFailed) throw new AppleSpeechLocaleError("INSTALL_FAILED", "INVALID_LOCALE_CLI_OUTPUT");
      if (result.exitCode === 0 && completed) return { locale, installed: true };
      if (result.exitCode === 0) throw new AppleSpeechLocaleError("INSTALL_NOT_COMPLETED");
      if (result.exitCode === 2) throw new AppleSpeechLocaleError("INSTALL_REQUEST_FAILED");
      throw new AppleSpeechLocaleError("INSTALL_FAILED", `LOCALE_CLI_EXIT_${result.exitCode ?? "SIGNAL"}`);
    } catch (error) {
      throw failureFrom(error, options.signal);
    } finally {
      this.active = null;
      this.installing = false;
      this.options.probe.invalidate();
    }
  }
}
