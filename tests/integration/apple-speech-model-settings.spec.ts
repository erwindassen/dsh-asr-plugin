import { afterEach, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { modelPackFingerprint } from "../../src/assets/model-pack.js";
import { readAssetManifest } from "../../src/assets/verify-assets.js";
import { readModelSettings } from "../../src/assets/model-settings.js";
import { resolveAppleRuntimeAssets } from "../../src/assets/runtime-mode.js";
import { createAppleProcessingIdentity } from "../../src/assets/processing-identity.js";
import type {
  AppleSpeechProbeResult,
  AppleSpeechProbeSource,
} from "../../src/apple-speech/runtime-descriptor.js";
import { cleanupRuntimeAssetsFixtures, createModelPackFixture } from "../helpers/runtime-assets-fixture.js";

afterEach(cleanupRuntimeAssetsFixtures);

const RUNTIME: AppleSpeechProbeResult = {
  available: true,
  osVersion: "26.0",
  osBuild: "25A123",
  supported: ["en_US", "zh_CN"],
  installed: ["zh_CN"],
  addonSha256: "a".repeat(64),
};

function probeSource(result: AppleSpeechProbeResult | (() => Promise<AppleSpeechProbeResult>)): AppleSpeechProbeSource {
  return { probe: async () => typeof result === "function" ? result() : result };
}

describe("readModelSettings for Apple Speech", () => {
  it("reports a verified, installed and allowlisted locale as selected", async () => {
    const fixture = await createModelPackFixture();
    const status = await readModelSettings({
      dataRoot: fixture.dataRoot, packageRoot: fixture.packageRoot,
      engine: "apple", appleSpeechLocale: "zh_CN", appleSpeechProbe: probeSource(RUNTIME),
    });
    expect(status).toMatchObject({
      engine: "apple", mode: "enhanced", preference: null, inheritedLegacy: false, selectedReady: true,
      base: { state: "missing", issues: [] }, parakeet: { state: "missing", issues: [] },
      punctuation: { state: "missing", issues: [] }, native: { state: "missing", issues: [] },
      dataDirectory: fixture.dataRoot,
      apple: {
        available: true, reason: null, locale: "zh_CN", localeAllowlisted: true, localeInstalled: true,
        osVersion: "26.0", osBuild: "25A123", supported: ["en_US", "zh_CN"], installed: ["zh_CN"],
      },
    });
  });

  it("explains why the selected Apple locale is not ready", async () => {
    const fixture = await createModelPackFixture();
    const read = (appleSpeechLocale: string | undefined, runtime = RUNTIME) => readModelSettings({
      dataRoot: fixture.dataRoot, packageRoot: fixture.packageRoot,
      engine: "apple", ...(appleSpeechLocale === undefined ? {} : { appleSpeechLocale }),
      appleSpeechProbe: probeSource(runtime),
    });
    expect((await read("en_US")).apple).toMatchObject({
      available: true, reason: "LOCALE_NOT_INSTALLED", locale: "en_US", localeAllowlisted: true, localeInstalled: false,
    });
    expect(await read("en_US")).toMatchObject({ selectedReady: false });
    expect((await read("ja_JP")).apple).toMatchObject({
      reason: "LOCALE_NOT_ALLOWLISTED", locale: "ja_JP", localeAllowlisted: false, localeInstalled: false,
    });
    expect((await read(undefined)).apple).toMatchObject({
      reason: "LOCALE_NOT_SELECTED", locale: null, localeAllowlisted: false, localeInstalled: false,
    });
  });

  it("treats an empty or whitespace-only locale as not selected", async () => {
    const fixture = await createModelPackFixture();
    for (const empty of ["", " ", "   \t\n"]) {
      const status = await readModelSettings({
        dataRoot: fixture.dataRoot, packageRoot: fixture.packageRoot,
        engine: "apple", appleSpeechLocale: empty, appleSpeechProbe: probeSource(RUNTIME),
      });
      expect(status.selectedReady).toBe(false);
      expect(status.apple).toMatchObject({
        available: true, reason: "LOCALE_NOT_SELECTED", locale: null, localeAllowlisted: false, localeInstalled: false,
      });
    }
    const trimmed = await readModelSettings({
      dataRoot: fixture.dataRoot, packageRoot: fixture.packageRoot,
      engine: "apple", appleSpeechLocale: " zh_CN ", appleSpeechProbe: probeSource(RUNTIME),
    });
    expect(trimmed.apple).toMatchObject({ reason: null, locale: "zh_CN", localeAllowlisted: true, localeInstalled: true });
    expect(trimmed.selectedReady).toBe(true);
  });

  it("maps an unavailable runtime to its reason without throwing", async () => {
    const fixture = await createModelPackFixture();
    const unavailable: AppleSpeechProbeResult = {
      available: false, reason: "OS_UNSUPPORTED", osVersion: "15.7", osBuild: "24G231",
      supported: ["en_US"], installed: [], addonSha256: null,
    };
    const status = await readModelSettings({
      dataRoot: fixture.dataRoot, packageRoot: fixture.packageRoot,
      engine: "apple", appleSpeechLocale: "en_US", appleSpeechProbe: probeSource(unavailable),
    });
    expect(status.selectedReady).toBe(false);
    expect(status.apple).toMatchObject({
      available: false, reason: "OS_UNSUPPORTED", locale: "en_US", localeAllowlisted: true, localeInstalled: false,
      osVersion: "15.7", osBuild: "24G231", supported: ["en_US"], installed: [],
    });
  });

  it("treats a throwing or absent probe as PROBE_FAILED", async () => {
    const fixture = await createModelPackFixture();
    const thrown = await readModelSettings({
      dataRoot: fixture.dataRoot, packageRoot: fixture.packageRoot,
      engine: "apple", appleSpeechLocale: "en_US",
      appleSpeechProbe: probeSource(async () => { throw new Error("boom"); }),
    });
    expect(thrown.apple).toMatchObject({ available: false, reason: "PROBE_FAILED", supported: [], installed: [] });
    const absent = await readModelSettings({
      dataRoot: fixture.dataRoot, packageRoot: fixture.packageRoot, engine: "apple", appleSpeechLocale: "en_US",
    });
    expect(absent.apple).toMatchObject({ available: false, reason: "PROBE_FAILED" });
    expect(absent.selectedReady).toBe(false);
  });

  it("keeps the existing Paraformer and Parakeet status contract unchanged", async () => {
    const fixture = await createModelPackFixture();
    const paraformer = await readModelSettings({ dataRoot: fixture.dataRoot, packageRoot: fixture.packageRoot });
    expect(paraformer).toMatchObject({ engine: "paraformer", mode: "base", selectedReady: false });
    expect(paraformer.apple).toBeUndefined();
    expect(paraformer.base.state).toBeDefined();
  });
});

describe("resolveAppleRuntimeAssets", () => {
  const identity = createAppleProcessingIdentity(
    { osVersion: "26.0", osBuild: "25A123", addonSha256: "a".repeat(64) }, "enhanced", "zh_CN");

  it("builds the Apple processing identity without any manifest model pack", async () => {
    const fixture = await createModelPackFixture();
    const assets = await resolveAppleRuntimeAssets({
      dataRoot: fixture.dataRoot, packageRoot: fixture.packageRoot,
      mode: "enhanced", locale: "zh_CN", runtime: RUNTIME,
    });
    expect(assets.processing).toEqual({ identity, punctuationRoot: null, appleSpeechLocale: "zh_CN" });
    expect(assets.engineFingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(assets.modelSetFingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(assets.packagedNativeRoot).toBe(`${fixture.packageRoot}/dist`);
    expect(assets.modelRoot).toBe(`${fixture.dataRoot}/assets/${assets.modelSetFingerprint}`);
  });

  it("uses the shared base pack root when it is installed", async () => {
    const fixture = await createModelPackFixture();
    const manifest = await readAssetManifest(`${fixture.packageRoot}/dist/assets/manifest.json`);
    const baseRoot = `${fixture.dataRoot}/assets/${modelPackFingerprint(manifest, "base")}`;
    await mkdir(baseRoot, { recursive: true });
    const assets = await resolveAppleRuntimeAssets({
      dataRoot: fixture.dataRoot, packageRoot: fixture.packageRoot,
      mode: "enhanced", locale: "zh_CN", runtime: RUNTIME,
    });
    expect(assets.modelRoot).toBe(baseRoot);
    expect(assets.processing.appleSpeechLocale).toBe("zh_CN");
  });

  it("derives the identity digest from the exact addon and OS runtime", async () => {
    const fixture = await createModelPackFixture();
    const assets = await resolveAppleRuntimeAssets({
      dataRoot: fixture.dataRoot, packageRoot: fixture.packageRoot,
      mode: "enhanced", locale: "zh_CN", runtime: RUNTIME,
    });
    const expected = createHash("sha256")
      .update(`apple-speech-engine-v1\0${JSON.stringify({
        addonSha256: "a".repeat(64), locale: "zh_CN", mode: "enhanced", osBuild: "25A123", osVersion: "26.0",
      })}`).digest("hex");
    expect(assets.processing.identity.engineFingerprint).toBe(expected);
    expect(assets.processing.identity.engine).toBe("apple");
  });

  it("refuses an unavailable runtime or an unqualified locale", async () => {
    const fixture = await createModelPackFixture();
    const base = { dataRoot: fixture.dataRoot, packageRoot: fixture.packageRoot, mode: "enhanced" as const, locale: "zh_CN" };
    await expect(resolveAppleRuntimeAssets({
      ...base, runtime: { ...RUNTIME, available: false, reason: "ADDON_HASH_MISMATCH" },
    })).rejects.toMatchObject({ code: "MODEL_NOT_READY" });
    await expect(resolveAppleRuntimeAssets({
      ...base, locale: "ja_JP", runtime: { ...RUNTIME, installed: ["ja_JP"] },
    })).rejects.toMatchObject({ code: "MODEL_NOT_READY" });
    await expect(resolveAppleRuntimeAssets({
      ...base, locale: "en_US", runtime: { ...RUNTIME, osVersion: null },
    })).rejects.toMatchObject({ code: "MODEL_NOT_READY" });
  });
});
