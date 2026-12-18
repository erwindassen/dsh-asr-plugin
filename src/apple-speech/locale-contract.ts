/**
 * Client-safe contract for Apple Speech locale discovery and on-demand
 * language installation. The Host owns process access; the settings client
 * only reads this shape over the loopback recording RPC.
 */

/** The two locales the Host accepts for discovery and installation. */
export const APPLE_SPEECH_QUALIFIED_LOCALES = ["en_US", "zh_CN"] as const;

/** Install failures the settings client can name in a user-facing message. */
export const APPLE_SPEECH_INSTALL_ERROR_CODES = [
  "LOCALE_NOT_ALLOWED",
  "LOCALE_UNAVAILABLE",
  "UNSUPPORTED_OS",
  "RUNTIME_UNAVAILABLE",
  "INSTALL_IN_PROGRESS",
  "INSTALL_REQUEST_FAILED",
  "INSTALL_FAILED",
  "INSTALL_NOT_COMPLETED",
  "INSTALL_ABORTED",
  "INSTALL_TIMEOUT",
] as const;

export type AppleSpeechInstallErrorCode = typeof APPLE_SPEECH_INSTALL_ERROR_CODES[number];

/** Error codes the locale CLI itself reports as a final JSON event. */
export const APPLE_SPEECH_CLI_ERROR_CODES = [
  "LOCALE_NOT_ALLOWED",
  "LOCALE_UNAVAILABLE",
  "INSTALL_REQUEST_FAILED",
  "INSTALL_FAILED",
  "INSTALL_NOT_COMPLETED",
  "UNSUPPORTED_OS",
] as const;

export type AppleSpeechCliErrorCode = typeof APPLE_SPEECH_CLI_ERROR_CODES[number];

export function isQualifiedAppleSpeechLocale(value: string): boolean {
  return (APPLE_SPEECH_QUALIFIED_LOCALES as readonly string[]).includes(value);
}

export type AppleSpeechLocaleEntry = {
  identifier: string;
  installed: boolean;
  /** Qualified locales are the allowlisted locales available on this OS. */
  qualified: boolean;
};

export type AppleSpeechInstallProgress = {
  locale: string;
  /** Fraction in [0, 1] reported by the system locale installer. */
  fractionCompleted: number;
};

export type AppleSpeechLocaleStatus = {
  available: boolean;
  /** Probe reason when unavailable (for example `OS_UNSUPPORTED`); null when available. */
  reason: string | null;
  osVersion: string | null;
  osBuild: string | null;
  locales: AppleSpeechLocaleEntry[];
  install: AppleSpeechInstallProgress | null;
};

export type AppleSpeechInstallResult = {
  locale: string;
  installed: true;
};
