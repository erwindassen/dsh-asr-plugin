#!/usr/bin/env node
/**
 * Prepare a complete installable release tree for the xcode-27 fork release
 * flow. The runner only has the Apple Speech toolchain, so the legacy native
 * payload (FBank/hcluster addons and the recording helper) is carried
 * unchanged from the previous `release/desktop` tree and verified against the
 * pins already recorded in this source tree.
 *
 * Usage:
 *   node scripts/release/prepare-apple-release.mjs \
 *     --previous <dir with the previous release tree> \
 *     --out <dir for the assembled release tree> \
 *     --version <X.Y.Z-fork.N>
 *
 * Run `pnpm run build` first: the compiled `dist/assets` modules verify the
 * carried recording helper and the assembler reads the package `files`
 * allowlist.
 */

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { copyFile, cp, lstat, mkdir, open, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { assembleReleaseArtifacts, releaseArtifactFiles } from "../assemble-release-artifacts.mjs";
import {
  ClosedPilotNativeReleaseError,
  verifyClosedPilotPackInventory,
} from "./closed-pilot-native.mjs";
import {
  assertAppleSpeechQualifiedToolchain,
  buildAndVerifyAppleSpeech,
  readAppleSpeechInventory,
} from "./apple-speech-inventory.mjs";
import { REBUILT_NATIVE_ASSETS } from "./native-release-inventory.mjs";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

/** Parse `--previous <dir> --out <dir> --version <X.Y.Z-suffix>` arguments. */
export function parsePrepareArguments(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 2) {
    const key = argv[index];
    const value = argv[index + 1];
    if (key === undefined || !["--previous", "--out", "--version"].includes(key)
      || value === undefined || value.length === 0) {
      throw new Error("usage: prepare-apple-release.mjs --previous <dir> --out <dir> --version <X.Y.Z-suffix>");
    }
    if (key.slice(2) in options) throw new Error(`duplicate argument: ${key}`);
    options[key.slice(2)] = value;
  }
  for (const key of ["previous", "out", "version"]) {
    if (options[key] === undefined) throw new Error(`missing required argument: --${key}`);
  }
  return options;
}

function carriedError(message, assetId, options = {}) {
  return new ClosedPilotNativeReleaseError("RELEASE_BINARY_MISMATCH", message, { assetId, ...options });
}

async function identifyCarriedFile(filePath, assetId) {
  let info;
  try {
    info = await lstat(filePath);
  } catch (cause) {
    throw carriedError(`previous release payload is missing ${filePath}`, assetId, { cause });
  }
  if (!info.isFile() || info.isSymbolicLink()) {
    throw carriedError(`previous release payload is not a regular file: ${filePath}`, assetId);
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
    return { byteLength, sha256: hash.digest("hex") };
  } catch (cause) {
    throw carriedError(`cannot read previous release payload file: ${filePath}`, assetId, { cause });
  } finally {
    if (file !== undefined) await file.close();
  }
}

/**
 * Verify the carried FBank and hcluster addons against the legacy pins in
 * `src/assets/manifest.json` (via native-release-inventory).
 */
export async function verifyCarriedNativeAddons(previousRoot) {
  const carried = [];
  for (const asset of REBUILT_NATIVE_ASSETS) {
    const relativePath = `dist/${asset.relativePath}`;
    const identity = await identifyCarriedFile(join(previousRoot, relativePath), asset.id);
    if (identity.byteLength !== asset.byteLength || identity.sha256 !== asset.sha256) {
      throw carriedError(
        `carried ${asset.id} from the previous release differs from the recorded native pin (expected ${asset.byteLength} bytes sha256 ${asset.sha256}; found ${identity.byteLength} bytes sha256 ${identity.sha256})`,
        asset.id,
      );
    }
    carried.push({ path: relativePath, ...identity });
  }
  return carried;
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

/**
 * Verify the carried recording helper tree with the built asset verifier
 * (manifest hashes, bundle layout, ad-hoc code signature). The helper is
 * carried so its CDHash, and therefore the user's Screen Recording and
 * Microphone grants, do not change.
 */
export async function verifyCarriedHelper(root, previousRoot) {
  const { verifyRecordingHelperAssets } = await import(
    pathToFileURL(resolve(root, "dist/assets/recording-helper-assets.js")).href
  );
  const { inspectRecordingHelperSignature } = await import(
    pathToFileURL(resolve(root, "dist/assets/recording-helper-signature.js")).href
  );
  const helperRoot = join(previousRoot, "dist/recording-helper");
  let verified;
  try {
    verified = await verifyRecordingHelperAssets({
      appRoot: join(helperRoot, "DSHASRRecordingHelper.app"),
      manifestPath: join(helperRoot, "manifest.json"),
      inspectSignature: (input) => inspectRecordingHelperSignature(input, runCodesign),
    });
  } catch (cause) {
    throw carriedError(
      `carried recording helper from the previous release failed verification: ${cause instanceof Error ? cause.message : String(cause)}`,
      "recording-helper",
      { cause },
    );
  }
  if (verified.signingMode !== "ad-hoc" || verified.teamIdentifier !== null) {
    throw carriedError("carried recording helper is not the public ad-hoc build", "recording-helper");
  }
  return {
    signingMode: verified.signingMode,
    manifestSha256: verified.manifestSha256,
    carriedFrom: helperRoot,
  };
}

/**
 * Prepare the assembled release tree:
 *  1. require the Apple Speech pin and the qualified Xcode 27.3 toolchain;
 *  2. verify and carry the previous release's FBank/hcluster addons and helper;
 *  3. build, pin-verify and smoke the Apple Speech addon and locale CLI;
 *  4. verify the complete package inventory, then assemble the artifact tree.
 */
export async function prepareAppleRelease({ root = repositoryRoot, previous, out, version }) {
  const inventory = await readAppleSpeechInventory(root);
  const toolchain = assertAppleSpeechQualifiedToolchain();
  const previousRoot = resolve(previous);
  const outputRoot = resolve(out);
  const carriedNative = await verifyCarriedNativeAddons(previousRoot);
  const helper = await verifyCarriedHelper(root, previousRoot);

  const targetNative = resolve(root, "dist/native/darwin-arm64");
  await mkdir(targetNative, { recursive: true });
  for (const asset of REBUILT_NATIVE_ASSETS) {
    await copyFile(
      join(previousRoot, "dist", asset.relativePath),
      resolve(root, "dist", asset.relativePath),
    );
  }
  const helperTarget = resolve(root, "dist/recording-helper");
  await rm(helperTarget, { recursive: true, force: true });
  await cp(join(previousRoot, "dist/recording-helper"), helperTarget, {
    recursive: true,
    preserveTimestamps: true,
  });

  const appleSpeech = await buildAndVerifyAppleSpeech({
    repositoryRoot: root,
    outputDirectory: targetNative,
    inventory,
  });
  const packageFiles = await releaseArtifactFiles(root);
  const verified = await verifyClosedPilotPackInventory({
    repositoryRoot: root,
    packedPaths: packageFiles,
    scope: "all",
    appleSpeechInventory: inventory,
  });
  const fileCount = await assembleReleaseArtifacts({ root, out: outputRoot, version });
  return {
    version,
    output: outputRoot,
    fileCount,
    assets: verified.assets,
    appleSpeech: {
      addon: appleSpeech.addon,
      localeCli: appleSpeech.localeCli,
      smoke: appleSpeech.smoke,
    },
    helper,
    carriedNative,
    toolchain,
  };
}

const entry = process.argv[1];
if (entry !== undefined && resolve(entry) === fileURLToPath(import.meta.url)) {
  try {
    const options = parsePrepareArguments(process.argv.slice(2));
    const report = await prepareAppleRelease({
      previous: options.previous,
      out: options.out,
      version: options.version,
    });
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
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
