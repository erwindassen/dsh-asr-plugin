import type { ClientConnectionRpc } from "@deepseek-ai/dsh-client-connection/client";
import type {
  AppleSpeechReadiness,
  ModelGroupStatus,
  ModelSettingsStatus,
} from "../assets/model-settings-contract.js";
import type {
  AppleSpeechInstallProgress,
  AppleSpeechInstallResult,
  AppleSpeechLocaleEntry,
  AppleSpeechLocaleStatus,
} from "../apple-speech/locale-contract.js";
import { callRecordingRpc } from "./recording-rpc-transport.js";

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("INVALID_RESPONSE");
  return value as Record<string, unknown>;
}

function group(value: unknown): ModelGroupStatus {
  const item = record(value);
  if (!["ready", "missing", "invalid"].includes(String(item.state)) || !Array.isArray(item.issues)) {
    throw new Error("INVALID_RESPONSE");
  }
  const issues = item.issues.map((value: unknown) => {
    const issue = record(value);
    if (typeof issue.id !== "string" || typeof issue.code !== "string" || typeof issue.action !== "string") {
      throw new Error("INVALID_RESPONSE");
    }
    return { id: issue.id, code: issue.code, action: issue.action };
  });
  return { state: item.state as ModelGroupStatus["state"], issues };
}

function textList(value: unknown): readonly string[] {
  if (!Array.isArray(value) || value.some((entry: unknown) => typeof entry !== "string")) {
    throw new Error("INVALID_RESPONSE");
  }
  return value as string[];
}

function nullableString(value: unknown): string | null {
  if (value !== null && typeof value !== "string") throw new Error("INVALID_RESPONSE");
  return value;
}

function appleReadiness(value: unknown): AppleSpeechReadiness {
  const item = record(value);
  if (typeof item.available !== "boolean" ||
    (item.reason !== null && typeof item.reason !== "string") ||
    (item.locale !== null && typeof item.locale !== "string") ||
    typeof item.localeAllowlisted !== "boolean" || typeof item.localeInstalled !== "boolean" ||
    (item.osVersion !== null && typeof item.osVersion !== "string") ||
    (item.osBuild !== null && typeof item.osBuild !== "string")) {
    throw new Error("INVALID_RESPONSE");
  }
  return {
    available: item.available,
    reason: nullableString(item.reason),
    locale: nullableString(item.locale),
    localeAllowlisted: item.localeAllowlisted,
    localeInstalled: item.localeInstalled,
    osVersion: nullableString(item.osVersion),
    osBuild: nullableString(item.osBuild),
    supported: textList(item.supported),
    installed: textList(item.installed),
  };
}

export async function readModelStatus(rpc: ClientConnectionRpc, signal?: AbortSignal): Promise<ModelSettingsStatus> {
  const response = await callRecordingRpc(rpc, "models/status", {}, signal);
  if (!response.ok) throw new Error("MODEL_STATUS_FAILED");
  const item = record(response.value);
  if ((item.engine !== "paraformer" && item.engine !== "parakeet" && item.engine !== "apple") ||
    (item.mode !== "base" && item.mode !== "enhanced") ||
    (item.preference !== null && typeof item.preference !== "boolean") ||
    typeof item.inheritedLegacy !== "boolean" || typeof item.selectedReady !== "boolean" ||
    typeof item.dataDirectory !== "string") throw new Error("INVALID_RESPONSE");
  return { engine: item.engine, mode: item.mode, preference: item.preference,
    inheritedLegacy: item.inheritedLegacy,
    selectedReady: item.selectedReady, dataDirectory: item.dataDirectory,
    base: group(item.base), parakeet: group(item.parakeet),
    punctuation: group(item.punctuation), native: group(item.native),
    ...(item.apple === undefined ? {} : { apple: appleReadiness(item.apple) }) };
}


function appleLocaleEntry(value: unknown): AppleSpeechLocaleEntry {
  const item = record(value);
  if (typeof item.identifier !== "string" || item.identifier === "" ||
    typeof item.installed !== "boolean" || typeof item.qualified !== "boolean") {
    throw new Error("INVALID_RESPONSE");
  }
  return { identifier: item.identifier, installed: item.installed, qualified: item.qualified };
}

function appleInstallProgress(value: unknown): AppleSpeechInstallProgress {
  const item = record(value);
  if (typeof item.locale !== "string" || item.locale === "" || typeof item.fractionCompleted !== "number" ||
    !Number.isFinite(item.fractionCompleted) || item.fractionCompleted < 0 || item.fractionCompleted > 1) {
    throw new Error("INVALID_RESPONSE");
  }
  return { locale: item.locale, fractionCompleted: item.fractionCompleted };
}

export function parseAppleSpeechLocaleStatus(value: unknown): AppleSpeechLocaleStatus {
  const item = record(value);
  if (typeof item.available !== "boolean" ||
    (item.reason !== null && typeof item.reason !== "string") ||
    (item.osVersion !== null && typeof item.osVersion !== "string") ||
    (item.osBuild !== null && typeof item.osBuild !== "string") ||
    !Array.isArray(item.locales) ||
    (item.install !== null && item.install !== undefined && typeof item.install !== "object")) {
    throw new Error("INVALID_RESPONSE");
  }
  return {
    available: item.available,
    reason: nullableString(item.reason),
    osVersion: nullableString(item.osVersion),
    osBuild: nullableString(item.osBuild),
    locales: item.locales.map(appleLocaleEntry),
    install: item.install === null || item.install === undefined ? null : appleInstallProgress(item.install),
  };
}

export async function readAppleLocaleStatus(rpc: ClientConnectionRpc, signal?: AbortSignal): Promise<AppleSpeechLocaleStatus> {
  const response = await callRecordingRpc(rpc, "apple-speech/locales", {}, signal);
  if (!response.ok) throw new Error(response.error.message);
  return parseAppleSpeechLocaleStatus(response.value);
}

/**
 * Requests an on-demand locale installation. The RPC resolves once the
 * installer reports completion; progress is observed through locale status.
 * A failed install rejects with an `AppleSpeechInstallErrorCode` message.
 */
export async function installAppleSpeechLocale(
  rpc: ClientConnectionRpc, locale: string, signal?: AbortSignal,
): Promise<AppleSpeechInstallResult> {
  const response = await callRecordingRpc(rpc, "apple-speech/install", { locale }, signal);
  if (!response.ok) throw new Error(response.error.message);
  const item = record(response.value);
  if (item.locale !== locale || item.installed !== true) throw new Error("INVALID_RESPONSE");
  return { locale, installed: true };
}
