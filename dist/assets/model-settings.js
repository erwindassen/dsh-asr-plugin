import { join, resolve } from "node:path";
import { doctorRuntimeAssets } from "./runtime-assets.js";
import { configuredProcessingMode } from "./runtime-mode.js";
import { acquireModelStageLease } from "./runtime-assets-stage-lease.js";
import { readAssetManifest } from "./verify-assets.js";
import { isQualifiedAppleSpeechLocale } from "../apple-speech/qualified-locales.js";
import { createAppleSpeechRuntimeProbe } from "../apple-speech/runtime-descriptor.js";
function groupStatus(group) {
    const allMissing = group.checks.length > 0 && group.checks.every(check => check.hashStatus === "missing");
    return { state: group.ready ? "ready" : allMissing ? "missing" : "invalid", issues: group.issues };
}
const EMPTY_GROUP = Object.freeze({ state: "missing", issues: Object.freeze([]) });
function unavailableProbe() {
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
async function readAppleModelSettings(input) {
    const probe = input.appleSpeechProbe ??
        (input.subprocess === undefined
            ? null
            : createAppleSpeechRuntimeProbe({ subprocess: input.subprocess, packageRoot: input.packageRoot }));
    let runtime;
    if (probe === null) {
        runtime = unavailableProbe();
    }
    else {
        try {
            runtime = await probe.probe(input.signal === undefined ? {} : { signal: input.signal });
        }
        catch {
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
async function readModelSettingsWhileLeased(input) {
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
export async function readModelSettings(input, _legacyPreference) {
    const engine = input.engine ?? "paraformer";
    if (engine === "apple")
        return readAppleModelSettings(input);
    const lease = await acquireModelStageLease(input.dataRoot, input.signal);
    try {
        return await readModelSettingsWhileLeased(input);
    }
    finally {
        await lease[Symbol.asyncDispose]();
    }
}
//# sourceMappingURL=model-settings.js.map