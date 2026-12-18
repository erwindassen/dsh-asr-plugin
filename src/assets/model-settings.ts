import { join, resolve } from "node:path";
import { doctorRuntimeAssets } from "./runtime-assets.js";
import type { RuntimeAssetsInput } from "./runtime-assets.js";
import { configuredProcessingMode } from "./runtime-mode.js";
import { acquireModelStageLease } from "./runtime-assets-stage-lease.js";
import { readAssetManifest } from "./verify-assets.js";
import type { DoctorGroup } from "./runtime-assets-doctor.js";
import type { ModelGroupStatus, ModelSettingsStatus } from "./model-settings-contract.js";
import { isQualifiedAppleSpeechLocale } from "../apple-speech/qualified-locales.js";
import { createAppleSpeechRuntimeProbe } from "../apple-speech/runtime-descriptor.js";
import type {
  AppleSpeechProbeResult,
  AppleSpeechProbeSource,
  AppleSpeechSubprocess,
} from "../apple-speech/runtime-descriptor.js";

export interface ModelSettingsInput extends RuntimeAssetsInput {
  /** Long-lived cached probe wired by the host; a one-shot probe is built from `subprocess` otherwise. */
  readonly appleSpeechProbe?: AppleSpeechProbeSource;
  /** Selected Apple Speech locale (`apple_speech_locale`). */
  readonly appleSpeechLocale?: string;
  /** DSH subprocess service used to run the pinned locale inventory CLI. */
  readonly subprocess?: AppleSpeechSubprocess;
}

function groupStatus(group: DoctorGroup): ModelGroupStatus {
  const allMissing = group.checks.length > 0 && group.checks.every(check => check.hashStatus === "missing");
  return { state: group.ready ? "ready" : allMissing ? "missing" : "invalid", issues: group.issues };
}

const EMPTY_GROUP: ModelGroupStatus = Object.freeze({ state: "missing", issues: Object.freeze([]) });

function unavailableProbe(): AppleSpeechProbeResult {
  return Object.freeze({
    available: false,
    reason: "PROBE_FAILED",
    osVersion: null,
    osBuild: null,
    supported: Object.freeze([]),
    installed: Object.freeze([]),
    addonSha256: null,
  });
}

async function readAppleModelSettings(input: ModelSettingsInput): Promise<ModelSettingsStatus> {
  const probe: AppleSpeechProbeSource | null = input.appleSpeechProbe ??
    (input.subprocess === undefined
      ? null
      : createAppleSpeechRuntimeProbe({ subprocess: input.subprocess, packageRoot: input.packageRoot }));
  let runtime: AppleSpeechProbeResult;
  if (probe === null) {
    runtime = unavailableProbe();
  } else {
    try {
      runtime = await probe.probe(input.signal === undefined ? {} : { signal: input.signal });
    } catch {
      runtime = unavailableProbe();
    }
  }
  // The host passes the volatile setting verbatim, which defaults to "" when
  // unset; an empty or whitespace-only value means "no locale selected".
  const requestedLocale = (input.appleSpeechLocale ?? "").trim();
  const locale = requestedLocale.length === 0 ? null : requestedLocale;
  const localeAllowlisted = locale !== null && isQualifiedAppleSpeechLocale(locale);
  const localeInstalled = locale !== null && runtime.installed.includes(locale);
  const selectedReady = runtime.available && localeAllowlisted && localeInstalled;
  const reason = selectedReady ? null
    : !runtime.available ? (runtime.reason ?? "APPLE_SPEECH_UNAVAILABLE")
    : locale === null ? "LOCALE_NOT_SELECTED"
    : !localeAllowlisted ? "LOCALE_NOT_ALLOWLISTED"
    : "LOCALE_NOT_INSTALLED";
  return {
    engine: "apple",
    // Apple Speech is self-punctuating, so it always runs the enhanced block
    // path; the stored mode preference still enters the identity.
    mode: "enhanced",
    preference: null,
    inheritedLegacy: false,
    selectedReady,
    base: EMPTY_GROUP,
    parakeet: EMPTY_GROUP,
    punctuation: EMPTY_GROUP,
    native: EMPTY_GROUP,
    dataDirectory: resolve(input.dataRoot),
    apple: {
      available: runtime.available,
      reason,
      locale,
      localeAllowlisted,
      localeInstalled,
      osVersion: runtime.osVersion,
      osBuild: runtime.osBuild,
      supported: runtime.supported,
      installed: runtime.installed,
    },
  };
}

async function readModelSettingsWhileLeased(input: RuntimeAssetsInput): Promise<ModelSettingsStatus> {
  const report = await doctorRuntimeAssets(input);
  const engine = input.engine ?? "paraformer";
  const mode = await configuredProcessingMode({
    manifest: await readAssetManifest(join(resolve(input.packageRoot), "dist/assets/manifest.json")),
    modelRoot: join(resolve(input.dataRoot), "assets", report.modelSetFingerprint),
    modelStoreRoot: join(resolve(input.dataRoot), "assets"),
  }, engine);
  const selectedReady = engine === "parakeet"
    ? report.groups.parakeet.ready
    : mode === "enhanced" ? report.enhancedReady : report.ready;
  return {
    engine, mode, preference: null, inheritedLegacy: false,
    selectedReady,
    base: groupStatus(report.groups.base), parakeet: groupStatus(report.groups.parakeet),
    punctuation: groupStatus(report.groups.punctuation),
    native: groupStatus(report.groups.native), dataDirectory: resolve(input.dataRoot),
  };
}

export async function readModelSettings(input: ModelSettingsInput, _legacyPreference?: boolean): Promise<ModelSettingsStatus> {
  const engine = input.engine ?? "paraformer";
  if (engine === "apple") return readAppleModelSettings(input);
  const lease = await acquireModelStageLease(input.dataRoot, input.signal);
  try {
    return await readModelSettingsWhileLeased(input);
  } finally {
    await lease[Symbol.asyncDispose]();
  }
}
