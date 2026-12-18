/**
 * Apple Speech release inventory: pinned artifacts, qualified toolchain probe,
 * and the build/smoke boundary used by the closed-pilot and fork release flows.
 *
 * `src/assets/apple-speech.json` is both the release pin and the runtime
 * descriptor copied to `dist/assets/apple-speech.json` by the build. Apple
 * artifacts stay out of `src/assets/manifest.json` and `supply-chain.json`.
 *
 * @module scripts/release/apple-speech-inventory
 */

import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, mkdtemp, open, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { ClosedPilotNativeReleaseError } from "./closed-pilot-native-error.mjs";

/** Relative source path of the pinned Apple Speech descriptor. */
export const APPLE_SPEECH_INVENTORY_SOURCE_PATH = "src/assets/apple-speech.json";
/** Relative package path of the runtime descriptor produced by the build. */
export const APPLE_SPEECH_DESCRIPTOR_PATH = "dist/assets/apple-speech.json";
/** Relative package path of the Node-API Apple Speech addon. */
export const APPLE_SPEECH_ADDON_PATH = "dist/native/darwin-arm64/apple-speech.node";
/** Relative package path of the Apple Speech locale CLI. */
export const APPLE_SPEECH_LOCALE_CLI_PATH = "dist/native/darwin-arm64/dsh-asr-apple-locale";

/** Inventory shape of the Apple Speech addon for the native release inventory. */
export const APPLE_SPEECH_NATIVE_ASSET = Object.freeze({
  id: "apple-speech-addon",
  relativePath: "native/darwin-arm64/apple-speech.node",
});

/** Node-API version implemented by native/apple-speech. */
export const APPLE_SPEECH_API_VERSION = 1;
/** Minimum macOS version the Apple Speech artifacts are built for. */
export const APPLE_SPEECH_MINIMUM_MACOS = "26.0";

/**
 * Toolchain the Apple Speech artifacts are qualified against. Legacy FBank and
 * hcluster rebuilds use a different Apple toolchain (Apple clang 17.0.0, SDK
 * 26.0) and are probed separately by their own builders.
 */
export const APPLE_SPEECH_QUALIFIED_TOOLCHAIN = Object.freeze({
  xcodeVersion: "27.3",
  sdkVersion: "27.3",
  appleClangVersion: "21.0.0",
  nodeVersion: "24.22.3",
  pnpmVersion: "10.33.2",
});

const SHA256_PATTERN = /^[0-9a-f]{64}$/u;
const VERSION_PATTERN = /^\d+(?:\.\d+){1,2}$/u;
const INVENTORY_KEYS = ["schemaVersion", "apiVersion", "minimumMacOS", "addon", "localeCli"];
const ARTIFACT_KEYS = ["path", "sha256", "bytes"];
const SMOKE_TIMEOUT_MS = 180_000;
const BUILD_TIMEOUT_MS = 15 * 60_000;

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNodeError(value) {
  return value instanceof Error && "code" in value;
}

function sameKeys(value, expected) {
  const keys = Object.keys(value).sort();
  return keys.length === expected.length && [...expected].sort().every((key, index) => keys[index] === key);
}

function policyError(message, options = {}) {
  return new ClosedPilotNativeReleaseError("RELEASE_POLICY_MISMATCH", message, { assetId: "apple-speech", ...options });
}

function toolchainError(message, options = {}) {
  return new ClosedPilotNativeReleaseError("RELEASE_TOOLCHAIN_UNQUALIFIED", message, options);
}

function artifactError(message, assetId, options = {}) {
  return new ClosedPilotNativeReleaseError("RELEASE_BINARY_MISMATCH", message, { assetId, ...options });
}

function buildError(message, assetId = "apple-speech", options = {}) {
  return new ClosedPilotNativeReleaseError("RELEASE_BUILD_FAILED", message, { assetId, ...options });
}

function parsePinArtifact(value, expectedPath, label) {
  if (!isRecord(value) || !sameKeys(value, ARTIFACT_KEYS)) {
    throw policyError(`Apple Speech inventory ${label} must contain exactly path, sha256 and bytes`);
  }
  if (value.path !== expectedPath) {
    throw policyError(`Apple Speech inventory ${label} path must be ${expectedPath}`);
  }
  if (typeof value.sha256 !== "string" || !SHA256_PATTERN.test(value.sha256)) {
    throw policyError(`Apple Speech inventory ${label} is not pinned to a lowercase SHA-256 digest`);
  }
  if (!Number.isSafeInteger(value.bytes) || value.bytes <= 0) {
    throw policyError(`Apple Speech inventory ${label} does not pin a positive byte length`);
  }
  return { path: expectedPath, sha256: value.sha256, bytes: value.bytes };
}

/**
 * Validate and normalize a pinned Apple Speech descriptor. Rejects placeholders
 * and unknown fields so a pin drift cannot silently pass a release build.
 */
export function parseAppleSpeechInventory(value) {
  if (!isRecord(value) || !sameKeys(value, INVENTORY_KEYS)) {
    throw policyError(
      "Apple Speech inventory must contain exactly schemaVersion, apiVersion, minimumMacOS, addon and localeCli",
    );
  }
  if (value.schemaVersion !== 1) {
    throw policyError("Apple Speech inventory schemaVersion must be 1");
  }
  if (!Number.isSafeInteger(value.apiVersion) || value.apiVersion !== APPLE_SPEECH_API_VERSION) {
    throw policyError(`Apple Speech inventory apiVersion must be ${APPLE_SPEECH_API_VERSION}`);
  }
  if (typeof value.minimumMacOS !== "string" || value.minimumMacOS !== APPLE_SPEECH_MINIMUM_MACOS
    || !VERSION_PATTERN.test(value.minimumMacOS)) {
    throw policyError(`Apple Speech inventory minimumMacOS must be ${APPLE_SPEECH_MINIMUM_MACOS}`);
  }
  const addon = parsePinArtifact(value.addon, APPLE_SPEECH_ADDON_PATH, "addon");
  const localeCli = parsePinArtifact(value.localeCli, APPLE_SPEECH_LOCALE_CLI_PATH, "localeCli");
  return Object.freeze({
    schemaVersion: 1,
    apiVersion: APPLE_SPEECH_API_VERSION,
    minimumMacOS: APPLE_SPEECH_MINIMUM_MACOS,
    addon: Object.freeze(addon),
    localeCli: Object.freeze(localeCli),
  });
}

/**
 * Read and validate `src/assets/apple-speech.json`.
 *
 * @param repositoryRoot - repository root holding the pinned inventory.
 */
export async function readAppleSpeechInventory(repositoryRoot) {
  const path = resolve(repositoryRoot, APPLE_SPEECH_INVENTORY_SOURCE_PATH);
  let text;
  try {
    text = await readFile(path, "utf8");
  } catch (cause) {
    if (isNodeError(cause) && cause.code === "ENOENT") {
      throw policyError(
        "Apple Speech inventory src/assets/apple-speech.json is missing; record it from the xcode-27 qualification workflow (pnpm run qualify:apple-speech) before building or packing a release",
        { assetId: "apple-speech", cause },
      );
    }
    throw policyError("cannot read Apple Speech inventory src/assets/apple-speech.json", {
      assetId: "apple-speech", cause,
    });
  }
  let value;
  try {
    value = JSON.parse(text);
  } catch (cause) {
    throw policyError("Apple Speech inventory src/assets/apple-speech.json is not valid JSON", {
      assetId: "apple-speech", cause,
    });
  }
  return parseAppleSpeechInventory(value);
}

/**
 * Read the pinned inventory when present, or return null when no pin has been
 * recorded yet. A malformed pin still throws.
 */
export async function readAppleSpeechInventoryIfPresent(repositoryRoot) {
  const path = resolve(repositoryRoot, APPLE_SPEECH_INVENTORY_SOURCE_PATH);
  let text;
  try {
    text = await readFile(path, "utf8");
  } catch (cause) {
    if (isNodeError(cause) && cause.code === "ENOENT") return null;
    throw policyError("cannot read Apple Speech inventory src/assets/apple-speech.json", {
      assetId: "apple-speech", cause,
    });
  }
  let value;
  try {
    value = JSON.parse(text);
  } catch (cause) {
    throw policyError("Apple Speech inventory src/assets/apple-speech.json is not valid JSON", {
      assetId: "apple-speech", cause,
    });
  }
  return parseAppleSpeechInventory(value);
}

function reportArtifact(value, expectedBaseName, label) {
  if (!isRecord(value) || typeof value.sha256 !== "string" || !SHA256_PATTERN.test(value.sha256)
    || !Number.isSafeInteger(value.bytes) || value.bytes <= 0 || typeof value.path !== "string"
    || value.path.length === 0 || basename(value.path) !== expectedBaseName) {
    throw buildError(`Apple Speech build report has an invalid ${label} identity`);
  }
  return { sha256: value.sha256, bytes: value.bytes };
}

/**
 * Turn the report written by `scripts/build-apple-speech.mjs` into the
 * canonical descriptor with package-relative artifact paths.
 */
export function descriptorFromAppleSpeechBuildReport(report) {
  if (!isRecord(report)) throw buildError("Apple Speech build report is missing or invalid");
  if (report.apiVersion !== APPLE_SPEECH_API_VERSION) {
    throw buildError(`Apple Speech build reported apiVersion ${JSON.stringify(report.apiVersion)}; expected ${APPLE_SPEECH_API_VERSION}`);
  }
  if (report.minimumMacOS !== APPLE_SPEECH_MINIMUM_MACOS) {
    throw buildError(`Apple Speech build reported minimumMacOS ${JSON.stringify(report.minimumMacOS)}; expected ${APPLE_SPEECH_MINIMUM_MACOS}`);
  }
  const addon = reportArtifact(report.addon, "apple-speech.node", "addon");
  const localeCli = reportArtifact(report.localeCli, "dsh-asr-apple-locale", "localeCli");
  return parseAppleSpeechInventory({
    schemaVersion: 1,
    apiVersion: APPLE_SPEECH_API_VERSION,
    minimumMacOS: APPLE_SPEECH_MINIMUM_MACOS,
    addon: { path: APPLE_SPEECH_ADDON_PATH, ...addon },
    localeCli: { path: APPLE_SPEECH_LOCALE_CLI_PATH, ...localeCli },
  });
}

/** Throw unless two descriptors pin identical Apple Speech artifacts. */
export function assertAppleSpeechDescriptorPinned(descriptor, inventory) {
  if (descriptor.apiVersion !== inventory.apiVersion || descriptor.minimumMacOS !== inventory.minimumMacOS) {
    throw artifactError(
      `Apple Speech build output (apiVersion ${descriptor.apiVersion}, minimumMacOS ${descriptor.minimumMacOS}) does not match the pinned inventory (apiVersion ${inventory.apiVersion}, minimumMacOS ${inventory.minimumMacOS})`,
      "apple-speech",
    );
  }
  for (const [key, assetId] of [["addon", "apple-speech-addon"], ["localeCli", "apple-speech-locale-cli"]]) {
    const actual = descriptor[key];
    const expected = inventory[key];
    if (actual.sha256 !== expected.sha256 || actual.bytes !== expected.bytes) {
      throw artifactError(
        `Apple Speech ${key} bytes differ from the pinned inventory (expected ${expected.bytes} bytes sha256 ${expected.sha256}; built ${actual.bytes} bytes sha256 ${actual.sha256})`,
        assetId,
      );
    }
  }
}

/**
 * Resolve the Xcode developer directory for Apple Speech builds. A dual
 * toolchain machine can keep `DEVELOPER_DIR` on the legacy Xcode 26.0.1
 * toolchain and select Xcode 27.3 only for Apple Speech.
 */
export function appleSpeechDeveloperDir(env = process.env) {
  return resolve(
    env.DSH_APPLE_SPEECH_DEVELOPER_DIR ?? env.DEVELOPER_DIR ?? "/Applications/Xcode.app/Contents/Developer",
  );
}

function defaultRunToolchainCommand(command, args, env) {
  const result = spawnSync(command, args, {
    encoding: "utf8",
    env,
    timeout: 60_000,
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (result.error !== undefined) {
    throw toolchainError(`cannot run ${command}: ${result.error.message}`, { assetId: "apple-speech" });
  }
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

function runToolchainProbe(run, command, args, env, label) {
  let result;
  try {
    result = run(command, args, env);
  } catch (cause) {
    if (cause instanceof ClosedPilotNativeReleaseError) throw cause;
    throw toolchainError(`cannot probe ${label}: ${cause instanceof Error ? cause.message : String(cause)}`, {
      assetId: "apple-speech", cause,
    });
  }
  if (result.status !== 0) {
    const detail = `${result.stdout ?? ""}${result.stderr ?? ""}`.trim().split("\n")[0] ?? "";
    throw toolchainError(`cannot probe ${label} (exit ${result.status}): ${detail}`, {
      assetId: "apple-speech",
    });
  }
  return result.stdout ?? "";
}

/**
 * Probe and enforce the qualified Apple Speech toolchain: Xcode 27.3, macOS
 * 27.3 SDK, Apple clang 21.0.0, Node 24.22.3 and pnpm 10.33.2 on darwin/arm64.
 * Runs before any Apple Speech artifact is built.
 */
export function assertAppleSpeechQualifiedToolchain(options = {}) {
  const {
    env = process.env,
    platform = process.platform,
    architecture = process.arch,
    nodeVersion = process.versions.node,
    run = defaultRunToolchainCommand,
    developerDir = appleSpeechDeveloperDir(env),
  } = options;
  if (platform !== "darwin" || architecture !== "arm64") {
    throw toolchainError(
      `Apple Speech release builds require macOS on Apple Silicon (darwin/arm64); found ${platform}/${architecture}`,
      { assetId: "apple-speech" },
    );
  }
  const expected = APPLE_SPEECH_QUALIFIED_TOOLCHAIN;
  if (nodeVersion !== expected.nodeVersion) {
    throw toolchainError(
      `Apple Speech release builds require Node ${expected.nodeVersion}; found ${nodeVersion}`,
      { assetId: "apple-speech" },
    );
  }
  const xcodeEnv = { ...env, DEVELOPER_DIR: developerDir };
  const xcodeOutput = runToolchainProbe(run, "/usr/bin/xcodebuild", ["-version"], xcodeEnv, "Xcode");
  const xcodeVersion = /^Xcode (\d+(?:\.\d+){1,2})\b/m.exec(xcodeOutput)?.[1] ?? "unknown";
  const sdkVersion = runToolchainProbe(
    run, "/usr/bin/xcrun", ["--sdk", "macosx", "--show-sdk-version"], xcodeEnv, "macOS SDK version",
  ).trim();
  const clangOutput = runToolchainProbe(run, "/usr/bin/xcrun", ["clang", "--version"], xcodeEnv, "Apple clang");
  const appleClangVersion = /Apple clang version (\d+(?:\.\d+){1,2})\b/.exec(clangOutput)?.[1] ?? "unknown";
  const pnpmVersion = runToolchainProbe(run, "pnpm", ["--version"], env, "pnpm").trim();

  const mismatches = [];
  if (xcodeVersion !== expected.xcodeVersion) mismatches.push(`Xcode ${xcodeVersion} (expected ${expected.xcodeVersion})`);
  if (sdkVersion !== expected.sdkVersion) mismatches.push(`macOS SDK ${sdkVersion} (expected ${expected.sdkVersion})`);
  if (appleClangVersion !== expected.appleClangVersion) {
    mismatches.push(`Apple clang ${appleClangVersion} (expected ${expected.appleClangVersion})`);
  }
  if (pnpmVersion !== expected.pnpmVersion) mismatches.push(`pnpm ${pnpmVersion} (expected ${expected.pnpmVersion})`);
  if (mismatches.length > 0) {
    throw toolchainError(
      `Apple Speech release builds require the qualified toolchain; found ${mismatches.join(", ")} (DEVELOPER_DIR=${developerDir})`,
      { assetId: "apple-speech" },
    );
  }
  return {
    developerDir,
    xcodeVersion,
    sdkVersion,
    appleClangVersion,
    nodeVersion,
    pnpmVersion,
  };
}

/**
 * Run `scripts/build-apple-speech.mjs` into an output directory and return its
 * parsed build report. The caller decides where the output is published.
 */
export function runAppleSpeechBuild({ repositoryRoot, outputDirectory, reportPath, env = process.env }) {
  return new Promise((fulfill, reject) => {
    const child = spawn(
      process.execPath,
      [
        resolve(repositoryRoot, "scripts/build-apple-speech.mjs"),
        "--out", outputDirectory,
        "--report", reportPath,
      ],
      {
        cwd: repositoryRoot,
        env: { ...env, DEVELOPER_DIR: appleSpeechDeveloperDir(env) },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    const chunks = [];
    let byteLength = 0;
    const append = (chunk) => {
      if (byteLength < 2 * 1024 * 1024) chunks.push(chunk);
      byteLength += chunk.byteLength;
    };
    child.stdout.on("data", append);
    child.stderr.on("data", append);
    const timer = setTimeout(() => child.kill("SIGKILL"), BUILD_TIMEOUT_MS);
    timer.unref?.();
    child.once("error", (cause) => {
      clearTimeout(timer);
      reject(buildError(`cannot start scripts/build-apple-speech.mjs: ${cause.message}`));
    });
    child.once("close", async (status) => {
      clearTimeout(timer);
      const output = Buffer.concat(chunks).toString("utf8");
      if (status !== 0) {
        reject(buildError(
          `scripts/build-apple-speech.mjs failed (exit ${status}): ${output.trim().slice(-2000)}`,
        ));
        return;
      }
      try {
        const report = JSON.parse(await readFile(reportPath, "utf8"));
        fulfill(report);
      } catch (cause) {
        reject(buildError("scripts/build-apple-speech.mjs did not write a valid report", "apple-speech", { cause }));
      }
    });
  });
}

const SMOKE_SCRIPT = [
  'const { execFileSync } = require("node:child_process");',
  "const addonPath = process.argv[1], cliPath = process.argv[2], expectedApi = Number(process.argv[3]);",
  'let addon; try { addon = require(addonPath); } catch (error) { process.stderr.write("addon load failed: " + error.message); process.exit(20); }',
  'if (!addon || typeof addon !== "object" || typeof addon.describe !== "function" || typeof addon.Recognizer !== "function") { process.stderr.write("addon does not expose describe() and Recognizer"); process.exit(21); }',
  "let info; try { info = addon.describe(); } catch (error) { process.stderr.write('describe failed: ' + error.message); process.exit(22); }",
  'if (!info || info.apiVersion !== expectedApi || typeof info.osVersion !== "string" || info.osVersion.length === 0 || typeof info.osBuild !== "string" || info.osBuild.length === 0) { process.stderr.write("describe() returned an invalid identity"); process.exit(23); }',
  'let stdout; try { stdout = execFileSync(cliPath, ["locales", "--json"], { encoding: "utf8", timeout: 120000, maxBuffer: 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] }); } catch (error) { let failure; try { failure = JSON.parse(error.stdout || ""); } catch {} if (failure && failure.event === "error" && failure.code === "LOCALE_INVENTORY_FAILED") { process.stdout.write(JSON.stringify({ addon: { apiVersion: info.apiVersion, osVersion: info.osVersion, osBuild: info.osBuild }, locale: { available: false, reason: "LOCALE_INVENTORY_FAILED" } })); process.exit(0); } const detail = [error.stderr, error.stdout, error.message].filter(Boolean).join(" | "); process.stderr.write("locales --json failed: " + detail.slice(0, 500)); process.exit(24); }',
  'let listing; try { listing = JSON.parse(stdout); } catch { process.stderr.write("locales --json did not return JSON"); process.exit(25); }',
  'if (!listing || typeof listing.osVersion !== "string" || typeof listing.osBuild !== "string" || !Array.isArray(listing.supported) || listing.supported.length === 0 || !listing.supported.every((entry) => typeof entry === "string") || !Array.isArray(listing.installed) || !listing.installed.every((entry) => typeof entry === "string")) { process.stderr.write("locales --json returned an invalid inventory"); process.exit(26); }',
  "process.stdout.write(JSON.stringify({ addon: { apiVersion: info.apiVersion, osVersion: info.osVersion, osBuild: info.osBuild }, locale: { available: true, osVersion: listing.osVersion, osBuild: listing.osBuild, supportedCount: listing.supported.length, installedCount: listing.installed.length } }));",
].join("");

function runAppleSpeechSmoke({ addonPath, localeCliPath, apiVersion, env = process.env }) {
  return new Promise((fulfill, reject) => {
    const child = spawn(
      process.execPath,
      ["-e", SMOKE_SCRIPT, addonPath, localeCliPath, String(apiVersion)],
      { env, stdio: ["ignore", "pipe", "pipe"] },
    );
    const stdout = [];
    const stderr = [];
    let stdoutSize = 0;
    let stderrSize = 0;
    child.stdout.on("data", (chunk) => {
      if (stdoutSize < 64 * 1024) stdout.push(chunk);
      stdoutSize += chunk.byteLength;
    });
    child.stderr.on("data", (chunk) => {
      if (stderrSize < 16 * 1024) stderr.push(chunk);
      stderrSize += chunk.byteLength;
    });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, SMOKE_TIMEOUT_MS);
    timer.unref?.();
    child.once("error", (cause) => {
      clearTimeout(timer);
      reject(artifactError(`Apple Speech runtime smoke could not start: ${cause.message}`, "apple-speech", { cause }));
    });
    child.once("close", (status) => {
      clearTimeout(timer);
      if (timedOut) {
        reject(artifactError("Apple Speech runtime smoke timed out", "apple-speech"));
        return;
      }
      if (status !== 0) {
        const detail = Buffer.concat(stderr).toString("utf8").trim().slice(0, 500);
        reject(artifactError(
          `Apple Speech runtime smoke failed (exit ${status}): ${detail || "no diagnostic output"}`,
          "apple-speech",
        ));
        return;
      }
      try {
        fulfill(JSON.parse(Buffer.concat(stdout).toString("utf8")));
      } catch (cause) {
        reject(artifactError("Apple Speech runtime smoke returned invalid JSON", "apple-speech", { cause }));
      }
    });
  });
}

async function identifyArtifact(filePath, assetId) {
  let info;
  try {
    info = await lstat(filePath);
  } catch (cause) {
    throw artifactError(`Apple Speech artifact is missing: ${basename(filePath)}`, assetId, { cause });
  }
  if (!info.isFile() || info.isSymbolicLink()) {
    throw artifactError(`Apple Speech artifact is not a regular file: ${basename(filePath)}`, assetId);
  }
  let file;
  try {
    file = await open(filePath, constants.O_RDONLY | constants.O_NOFOLLOW);
    const hash = createHash("sha256");
    const buffer = Buffer.allocUnsafe(64 * 1024);
    let byteLength = 0;
    while (true) {
      const { bytesRead } = await file.read(buffer, 0, buffer.byteLength, null);
      if (bytesRead === 0) break;
      hash.update(buffer.subarray(0, bytesRead));
      byteLength += bytesRead;
    }
    return { byteLength, sha256: hash.digest("hex"), mode: info.mode };
  } catch (cause) {
    throw artifactError(`cannot read Apple Speech artifact: ${basename(filePath)}`, assetId, { cause });
  } finally {
    if (file !== undefined) await file.close();
  }
}

/**
 * Verify concrete Apple Speech files against a pinned descriptor: byte length,
 * SHA-256, CLI executable mode, then a Node-child smoke (`describe()` plus
 * `locales --json`). No transcription or model download is involved.
 */
export async function verifyAppleSpeechArtifacts({
  addonPath,
  localeCliPath,
  inventory,
  env = process.env,
}) {
  const addonIdentity = await identifyArtifact(addonPath, "apple-speech-addon");
  if (addonIdentity.byteLength !== inventory.addon.bytes || addonIdentity.sha256 !== inventory.addon.sha256) {
    throw artifactError(
      `Apple Speech addon bytes do not match the pinned inventory (expected ${inventory.addon.bytes} bytes sha256 ${inventory.addon.sha256}; found ${addonIdentity.byteLength} bytes sha256 ${addonIdentity.sha256})`,
      "apple-speech-addon",
    );
  }
  const cliIdentity = await identifyArtifact(localeCliPath, "apple-speech-locale-cli");
  if (cliIdentity.byteLength !== inventory.localeCli.bytes || cliIdentity.sha256 !== inventory.localeCli.sha256) {
    throw artifactError(
      `Apple Speech locale CLI bytes do not match the pinned inventory (expected ${inventory.localeCli.bytes} bytes sha256 ${inventory.localeCli.sha256}; found ${cliIdentity.byteLength} bytes sha256 ${cliIdentity.sha256})`,
      "apple-speech-locale-cli",
    );
  }
  if ((cliIdentity.mode & 0o111) !== 0o111) {
    throw artifactError(
      "Apple Speech locale CLI lost its executable mode",
      "apple-speech-locale-cli",
    );
  }
  const smoke = await runAppleSpeechSmoke({
    addonPath,
    localeCliPath,
    apiVersion: inventory.apiVersion,
    env,
  });
  return {
    addon: { path: inventory.addon.path, byteLength: addonIdentity.byteLength, sha256: addonIdentity.sha256 },
    localeCli: { path: inventory.localeCli.path, byteLength: cliIdentity.byteLength, sha256: cliIdentity.sha256 },
    smoke,
  };
}

/**
 * Build Apple Speech artifacts into `outputDirectory` and verify them against
 * the pinned inventory: report identity, file hashes, CLI mode and smoke.
 */
export async function buildAndVerifyAppleSpeech({ repositoryRoot, outputDirectory, inventory, env = process.env }) {
  await mkdir(outputDirectory, { recursive: true });
  const reportDirectory = await mkdtemp(join(tmpdir(), "dsh-apple-speech-report-"));
  try {
    const report = await runAppleSpeechBuild({
      repositoryRoot,
      outputDirectory,
      reportPath: join(reportDirectory, "report.json"),
      env,
    });
    const descriptor = descriptorFromAppleSpeechBuildReport(report);
    assertAppleSpeechDescriptorPinned(descriptor, inventory);
    const verified = await verifyAppleSpeechArtifacts({
      addonPath: join(outputDirectory, "apple-speech.node"),
      localeCliPath: join(outputDirectory, "dsh-asr-apple-locale"),
      inventory,
      env,
    });
    return { descriptor, ...verified };
  } finally {
    await rm(reportDirectory, { force: true, recursive: true });
  }
}

/**
 * CLI:
 *   node scripts/release/apple-speech-inventory.mjs build
 *   node scripts/release/apple-speech-inventory.mjs verify
 *
 * `build` enforces the qualified toolchain, builds into
 * dist/native/darwin-arm64, and verifies against src/assets/apple-speech.json.
 * `verify` only checks the existing artifacts and runs the smoke probe.
 */
async function runCli(argv) {
  const repositoryRoot = resolve(fileURLToPath(new URL("../..", import.meta.url)));
  const [action, ...extra] = argv;
  if ((action !== "build" && action !== "verify") || extra.length > 0) {
    throw new Error("usage: apple-speech-inventory.mjs build | verify");
  }
  const inventory = await readAppleSpeechInventory(repositoryRoot);
  if (action === "verify") {
    const verified = await verifyAppleSpeechArtifacts({
      addonPath: resolve(repositoryRoot, inventory.addon.path),
      localeCliPath: resolve(repositoryRoot, inventory.localeCli.path),
      inventory,
    });
    process.stdout.write(`${JSON.stringify({ assets: [verified.addon, verified.localeCli], smoke: verified.smoke })}\n`);
    return;
  }
  const toolchain = assertAppleSpeechQualifiedToolchain();
  const outputDirectory = resolve(repositoryRoot, "dist/native/darwin-arm64");
  const built = await buildAndVerifyAppleSpeech({ repositoryRoot, outputDirectory, inventory });
  process.stdout.write(`${JSON.stringify({
    assets: [built.addon, built.localeCli],
    smoke: built.smoke,
    toolchain,
  })}\n`);
}

const entry = process.argv[1];
if (entry !== undefined && resolve(entry) === fileURLToPath(import.meta.url)) {
  try {
    await runCli(process.argv.slice(2));
  } catch (error) {
    const failure = error instanceof ClosedPilotNativeReleaseError
      ? {
        code: error.code,
        message: error.message,
        ...(error.assetId === undefined ? {} : { assetId: error.assetId }),
      }
      : { code: "RELEASE_BUILD_FAILED", message: error instanceof Error ? error.message : String(error) };
    process.stderr.write(`${JSON.stringify(failure)}\n`);
    process.exitCode = 1;
  }
}
