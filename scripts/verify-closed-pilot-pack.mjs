#!/usr/bin/env node
/**
 * Verify a built package and its packed archive against release policy.
 *
 * Usage:
 *   node scripts/verify-closed-pilot-pack.mjs [--archive /path/to/package.tgz] [--scope all|legacy]
 *
 * The default scope `all` requires and verifies the Apple Speech addon, locale
 * CLI and runtime descriptor in addition to the legacy payload, and runs the
 * Apple Speech smoke probe (`describe()` and `locales --json`) on the extracted
 * archive. `--scope legacy` is the explicit legacy-only variant used by the
 * macOS 26 / Xcode 26.0.1 CI job. `DSH_CLOSED_PILOT_SCOPE` selects the scope
 * for callers that re-enter this script through `pnpm run pack:release`.
 */

import { spawn } from "node:child_process";
import { copyFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  CLOSED_HELPER_EXECUTABLE_PATHS,
  CLOSED_PILOT_EXECUTABLE_PATHS,
  ClosedPilotNativeReleaseError,
  verifyClosedPilotPackInventory,
  verifyPackedFbankDisclosure,
  verifyPackedExecutableModes,
} from "./release/closed-pilot-native.mjs";
import {
  readAppleSpeechInventory,
  verifyAppleSpeechArtifacts,
} from "./release/apple-speech-inventory.mjs";
import { verifyRecordingHelperAssets } from "../dist/assets/recording-helper-assets.js";
import { inspectRecordingHelperSignature } from "../dist/assets/recording-helper-signature.js";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** Parse verifier arguments and the scope environment fallback. */
export function parseVerifyArguments(argv, env = process.env) {
  let archive;
  let scope = env.DSH_CLOSED_PILOT_SCOPE ?? "all";
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--archive" || argument === "--scope") {
      const value = argv[index + 1];
      if (value === undefined || value.length === 0 || value.startsWith("--")) {
        throw new Error(`usage: verify-closed-pilot-pack.mjs [--archive /path/to/package.tgz] [--scope all|legacy]`);
      }
      if (argument === "--archive") archive = value;
      else scope = value;
      index += 1;
      continue;
    }
    throw new Error("usage: verify-closed-pilot-pack.mjs [--archive /path/to/package.tgz] [--scope all|legacy]");
  }
  if (scope !== "all" && scope !== "legacy") {
    throw new Error('--scope must be "all" or "legacy"');
  }
  return { archive, scope };
}

/**
 * Verify the current build and its packed archive (or an existing archive) and
 * return the verification report. In the `all` scope the Apple Speech smoke
 * probe runs on the extracted package.
 */
export async function inspectReleaseArchive(cwd, archive, { scope = "all" } = {}) {
  if (scope !== "all" && scope !== "legacy") {
    throw new Error('release scope must be "all" or "legacy"');
  }
  const appleSpeechInventory = scope === "all" ? await readAppleSpeechInventory(cwd) : undefined;
  const temporaryRoot = await mkdtemp(join(tmpdir(), "dsh-asr-pack-"));
  try {
    const pack = archive === undefined
      ? await inspectPnpmPack(cwd, temporaryRoot)
      : await inspectExistingArchive(archive, temporaryRoot);
    const packedPaths = pack.files.map((file) => file.path);
    const inventory = await verifyClosedPilotPackInventory({
      repositoryRoot: cwd,
      packedPaths,
      scope,
      appleSpeechInventory,
    });
    const packageRoot = await extractPackage(pack, temporaryRoot);
    await verifyClosedPilotPackInventory({
      repositoryRoot: packageRoot,
      packedPaths,
      scope,
      appleSpeechInventory,
    });
    const disclosure = await verifyPackedFbankDisclosure({ packageRoot });
    const helper = await verifyPackedHelper(packageRoot);
    let appleSpeech;
    if (scope === "all") {
      const verified = await verifyAppleSpeechArtifacts({
        addonPath: join(packageRoot, appleSpeechInventory.addon.path),
        localeCliPath: join(packageRoot, appleSpeechInventory.localeCli.path),
        inventory: appleSpeechInventory,
      });
      appleSpeech = { smoke: verified.smoke };
    }
    const modes = await verifyPackedExecutableModes({
      executablePaths: scope === "all" ? CLOSED_PILOT_EXECUTABLE_PATHS : CLOSED_HELPER_EXECUTABLE_PATHS,
      packageRoot,
    });
    return {
      ...inventory,
      disclosure,
      helper,
      ...(appleSpeech === undefined ? {} : { appleSpeech }),
      ...modes,
      packedFileCount: pack.files.length,
    };
  } finally {
    await rm(temporaryRoot, { force: true, recursive: true });
  }
}

async function inspectExistingArchive(archive, temporaryRoot) {
  const filename = join(temporaryRoot, basename(archive));
  await copyFile(resolve(archive), filename);
  const listing = await runBounded("/usr/bin/tar", ["-tzf", filename], temporaryRoot, true);
  const members = listing.trim().split("\n");
  if (members.some((path) => !path.startsWith("package/") || path.includes("\\")
    || path.split("/").some((part) => part === "." || part === ".."))) {
    throw new Error("archive members must be safe paths under package/");
  }
  const details = await runBounded("/usr/bin/tar", ["-tvzf", filename], temporaryRoot, true);
  if (details.trim().split("\n").some((line) => !/^[d-]/.test(line))) {
    throw new Error("archive may contain only directories and regular files");
  }
  const files = members.filter((path) => !path.endsWith("/"));
  return { filename, files: files.map((path) => ({ path: path.slice("package/".length) })) };
}

async function verifyPackedHelper(packageRoot) {
  const root = join(packageRoot, "dist/recording-helper");
  const verified = await verifyRecordingHelperAssets({
    appRoot: join(root, "DSHASRRecordingHelper.app"),
    manifestPath: join(root, "manifest.json"),
    inspectSignature: (input) => inspectRecordingHelperSignature(input, runCodesign),
  });
  if (verified.signingMode !== "ad-hoc" || verified.teamIdentifier !== null) {
    throw new ClosedPilotNativeReleaseError("RELEASE_PACK_INVALID",
      "packed recording helper is not the public ad-hoc build");
  }
  return { signingMode: verified.signingMode, manifestSha256: verified.manifestSha256 };
}

function runCodesign(args, cwd) {
  return new Promise((fulfill, reject) => {
    const child = spawn("/usr/bin/codesign", args, {
      cwd, stdio: ["ignore", "pipe", "pipe"],
    });
    const chunks = [];
    let size = 0;
    const append = (chunk) => {
      size += chunk.byteLength;
      if (size > 128 * 1024) child.kill();
      else chunks.push(chunk);
    };
    child.stdout.on("data", append);
    child.stderr.on("data", append);
    child.once("error", reject);
    child.once("close", (status) => size > 128 * 1024
      ? reject(new Error("codesign output exceeded limit"))
      : fulfill({ status, output: Buffer.concat(chunks).toString("utf8") }));
  });
}

async function inspectPnpmPack(cwd, destination) {
  const stdout = await runBounded("pnpm", [
    "pack",
    "--json",
    "--pack-destination",
    destination,
  ], cwd, true);
  const value = JSON.parse(stdout);
  if (!isPackInventory(value)) {
    throw new ClosedPilotNativeReleaseError(
      "RELEASE_PACK_INVALID",
      "pnpm pack returned an invalid inventory",
    );
  }
  return value;
}

async function extractPackage(pack, temporaryRoot) {
  const archiveName = basename(pack.filename);
  const archivePath = resolve(pack.filename);
  if (archivePath !== join(temporaryRoot, archiveName) || !archiveName.endsWith(".tgz")) {
    throw new ClosedPilotNativeReleaseError(
      "RELEASE_PACK_INVALID",
      "pnpm pack returned an unsafe archive name",
    );
  }
  const extractRoot = join(temporaryRoot, "extract");
  await mkdir(extractRoot);
  await runBounded(
    "/usr/bin/tar",
    ["-xzf", archivePath, "-C", extractRoot],
    temporaryRoot,
    false,
  );
  return join(extractRoot, "package");
}

function runBounded(command, args, cwd, captureStdout) {
  return new Promise((fulfill, reject) => {
    const child = spawn(command, args, {
      cwd,
      stdio: ["ignore", captureStdout ? "pipe" : "ignore", "ignore"],
    });
    const chunks = [];
    let byteLength = 0;
    child.stdout?.on("data", (chunk) => {
      byteLength += chunk.byteLength;
      if (byteLength > 2 * 1024 * 1024) child.kill();
      else chunks.push(chunk);
    });
    child.once("error", reject);
    child.once("close", (code) => {
      if (code !== 0 || byteLength > 2 * 1024 * 1024) {
        reject(new Error(`${command} failed`));
      } else {
        fulfill(Buffer.concat(chunks).toString("utf8"));
      }
    });
  });
}

function isPackInventory(value) {
  return typeof value === "object"
    && value !== null
    && typeof value.filename === "string"
    && Array.isArray(value.files)
    && value.files.every((file) =>
      typeof file === "object" && file !== null && typeof file.path === "string");
}

const entry = process.argv[1];
if (entry !== undefined && resolve(entry) === fileURLToPath(import.meta.url)) {
  try {
    const options = parseVerifyArguments(process.argv.slice(2));
    const report = await inspectReleaseArchive(repositoryRoot, options.archive, { scope: options.scope });
    process.stdout.write(`${JSON.stringify(report)}\n`);
  } catch (error) {
    const failure = error instanceof ClosedPilotNativeReleaseError
      ? { code: error.code, ...(error.assetId === undefined ? {} : { assetId: error.assetId }) }
      : { code: "RELEASE_PACK_INVALID", message: error instanceof Error ? error.message : String(error) };
    process.stderr.write(`${JSON.stringify(failure)}\n`);
    process.exitCode = 1;
  }
}
