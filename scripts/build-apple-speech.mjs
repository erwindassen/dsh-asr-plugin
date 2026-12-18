#!/usr/bin/env node
// Builds the Apple Speech native artifacts for Apple Silicon on macOS 26+:
//   apple-speech.node      Node-API addon wrapping SpeechAnalyzer/SpeechTranscriber
//   dsh-asr-apple-locale   host-only locale inventory / asset-installation CLI
//
// Usage:
//   node scripts/build-apple-speech.mjs [--out <dir>] [--report <file>]
//
// Defaults to dist/native/darwin-arm64 next to the package root. The report is
// the inventory consumed by the release assembly and the Apple Speech runtime
// descriptor; hashes are intentionally computed from whatever was just built
// (never hard-coded here). Paths in the report are package-relative when the
// artifact is inside the package and absolute otherwise.
//
// The build is offline: it uses only the installed, qualified Xcode toolchain
// (Xcode 27.3 / macOS 27.3 SDK) and the Node 24 headers shipped next to the
// running Node binary.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { existsSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const nativeRoot = resolve(packageRoot, "native/apple-speech");
const includeDir = join(nativeRoot, "include");
const bridgeSource = join(nativeRoot, "src/bridge.cc");
const coreSource = join(nativeRoot, "Sources/AppleSpeechCore.swift");
const localeCliSource = join(nativeRoot, "Sources/LocaleCLI/main.swift");
const headerSource = join(includeDir, "apple_speech_core.h");
const defaultOutDir = join(packageRoot, "dist/native/darwin-arm64");
const minimumMacOS = "26.0";
const deploymentTarget = `arm64-apple-macos${minimumMacOS}`;

function fail(message) {
  process.stderr.write(`build-apple-speech: ${message}\n`);
  process.exit(1);
}

function parseArguments(argv) {
  const options = { out: defaultOutDir, report: undefined };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--out" || argument === "--report") {
      const value = argv[index + 1];
      if (value === undefined || value.length === 0 || value.startsWith("--")) {
        fail(`${argument} requires a path value`);
      }
      options[argument === "--out" ? "out" : "report"] = resolve(value);
      index += 1;
      continue;
    }
    fail(`unknown argument: ${argument}`);
  }
  return options;
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: packageRoot,
    encoding: "utf8",
    stdio: options.inherit ? ["ignore", "inherit", "inherit"] : ["ignore", "pipe", "pipe"],
    env: options.env ?? process.env,
  });
  if (result.error !== undefined) {
    throw new Error(`${command} could not be started: ${result.error.message}`);
  }
  if (result.status !== 0) {
    const detail = options.inherit
      ? `exit code ${result.status}`
      : `${result.stdout ?? ""}${result.stderr ?? ""}`.trim().slice(0, 2000);
    throw new Error(`${command} failed (${detail})`);
  }
  return result;
}

function parseVersion(text) {
  const match = /(\d+(?:\.\d+){1,2})/.exec(text);
  if (match === null) throw new Error(`could not parse version from ${JSON.stringify(text)}`);
  return match[1];
}

function locateToolchain() {
  const developerDir = resolve(process.env.DEVELOPER_DIR ?? "/Applications/Xcode.app/Contents/Developer");
  if (!existsSync(developerDir)) {
    fail(`Xcode developer directory not found: ${developerDir} (set DEVELOPER_DIR or install Xcode 27.3)`);
  }
  const env = { ...process.env, DEVELOPER_DIR: developerDir };
  const toolchain = join(developerDir, "Toolchains/XcodeDefault.xctoolchain/usr/bin");
  const swiftc = join(toolchain, "swiftc");
  const clangxx = join(toolchain, "clang++");
  for (const tool of [swiftc, clangxx]) {
    if (!existsSync(tool)) fail(`missing qualified toolchain binary: ${tool}`);
  }

  const xcodeVersionResult = run("/usr/bin/xcodebuild", ["-version"], { env });
  const xcodeVersionText = `${xcodeVersionResult.stdout}`.trim();
  const xcodeVersionMatch = /^Xcode (\d+(?:\.\d+){1,2})\b/.exec(xcodeVersionText);
  if (xcodeVersionMatch === null || xcodeVersionMatch[1] !== "27.3") {
    fail(`qualified Apple Speech build requires Xcode 27.3; found: ${xcodeVersionText.split("\n")[0]}`);
  }

  const sdkResult = run("/usr/bin/xcrun", ["--sdk", "macosx", "--show-sdk-path"], { env });
  const sdkPath = `${sdkResult.stdout}`.trim();
  if (sdkPath.length === 0 || !existsSync(sdkPath)) {
    fail(`could not resolve the macOS SDK path (got ${JSON.stringify(sdkPath)})`);
  }
  if (basename(sdkPath) !== "MacOSX27.3.sdk") {
    fail(`qualified Apple Speech build requires the macOS 27.3 SDK (MacOSX27.3.sdk); found: ${sdkPath}`);
  }

  const swiftVersionResult = run(swiftc, ["--version"], { env });
  const swiftVersion = parseVersion(`${swiftVersionResult.stdout}`.split("\n")[0] ?? "");
  const clangVersionResult = run(clangxx, ["--version"], { env });
  const clangVersionLine = `${clangVersionResult.stdout}`.split("\n")[0] ?? "";
  const clangVersion = parseVersion(clangVersionLine);

  return {
    developerDir,
    env,
    swiftc,
    clangxx,
    sdkPath,
    xcodeVersion: xcodeVersionMatch[0],
    swiftVersion,
    clangVersionLine,
    clangVersion,
  };
}

function locateNodeHeaders() {
  const major = Number(process.versions.node.split(".")[0]);
  if (major !== 24) {
    fail(`Apple Speech artifacts must be built with Node 24 (running ${process.version}); use Node 24.22.3 or newer 24.x`);
  }
  const binary = realpathSync(process.execPath);
  const candidates = [
    process.env.NODE_INCLUDE_DIR,
    resolve(dirname(binary), "../include/node"),
    resolve(dirname(binary), "../include/node24"),
  ].filter((candidate) => typeof candidate === "string" && candidate.length > 0);
  for (const candidate of candidates) {
    if (existsSync(join(candidate, "node_api.h"))) return candidate;
  }
  fail(`Node 24 headers (node_api.h) not found next to ${binary}; set NODE_INCLUDE_DIR`);
}

function readApiVersion() {
  return readFile(headerSource, "utf8").then((header) => {
    const headerMatch = /#define\s+APPLE_SPEECH_API_VERSION\s+(\d+)/.exec(header);
    if (headerMatch === null) throw new Error("APPLE_SPEECH_API_VERSION is missing from apple_speech_core.h");
    const apiVersion = Number(headerMatch[1]);
    return readFile(coreSource, "utf8").then((core) => {
      const swiftMatch = /appleSpeechApiVersion:\s*Int32\s*=\s*(\d+)/.exec(core);
      if (swiftMatch === null || Number(swiftMatch[1]) !== apiVersion) {
        throw new Error("AppleSpeechCore.swift and apple_speech_core.h disagree about the API version");
      }
      return apiVersion;
    });
  });
}

async function describeArtifact(file) {
  const bytes = await readFile(file);
  const info = await stat(file);
  if (info.size !== bytes.length || bytes.length === 0) throw new Error(`unexpected artifact size for ${file}`);
  const rel = relative(packageRoot, file);
  const reportedPath = rel.length === 0 || rel.startsWith("..") || isAbsolute(rel)
    ? file
    : rel.split(sep).join("/");
  return {
    path: reportedPath,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    bytes: bytes.length,
  };
}

const options = parseArguments(process.argv.slice(2));
const apiVersion = await readApiVersion();
let toolchain;
try {
  toolchain = locateToolchain();
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}
let nodeIncludeDir;
try {
  nodeIncludeDir = locateNodeHeaders();
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}

const scratch = await mkdtemp(join(tmpdir(), "dsh-apple-speech-build-"));
const moduleCache = join(scratch, "ModuleCache");
const coreObject = join(scratch, "AppleSpeechCore.o");
const bridgeObject = join(scratch, "bridge.o");
const stagedAddon = join(scratch, "apple-speech.node");
const stagedLocaleCli = join(scratch, "dsh-asr-apple-locale");
const addonTarget = join(options.out, "apple-speech.node");
const localeCliTarget = join(options.out, "dsh-asr-apple-locale");

function buildStep(label, command, args) {
  process.stdout.write(`[apple-speech] ${label}\n`);
  try {
    run(command, args, { env: toolchain.env, inherit: true });
  } catch (error) {
    throw new Error(`${label} failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}

try {
  process.stdout.write(
    `[apple-speech] ${toolchain.xcodeVersion}, Swift ${toolchain.swiftVersion}, ${toolchain.clangVersionLine}, SDK ${toolchain.sdkPath}\n`,
  );
  if (toolchain.clangVersion !== "21.0.0") {
    process.stdout.write(
      `[apple-speech] note: qualified Xcode is expected to report Apple clang 21.0.0; found ${toolchain.clangVersion}\n`,
    );
  }

  buildStep("compile Swift Speech core", toolchain.swiftc, [
    "-swift-version", "5",
    "-target", deploymentTarget,
    "-O",
    "-whole-module-optimization",
    "-parse-as-library",
    "-emit-object",
    "-module-name", "AppleSpeechCore",
    "-module-cache-path", moduleCache,
    "-sdk", toolchain.sdkPath,
    coreSource,
    "-o", coreObject,
  ]);

  buildStep("compile Node-API bridge", toolchain.clangxx, [
    "-std=c++17",
    "-O2",
    "-fPIC",
    "-fvisibility=hidden",
    "-arch", "arm64",
    `-mmacosx-version-min=${minimumMacOS}`,
    "-isysroot", toolchain.sdkPath,
    "-isystem", nodeIncludeDir,
    "-I", includeDir,
    "-c", bridgeSource,
    "-o", bridgeObject,
  ]);

  buildStep("link apple-speech.node", toolchain.clangxx, [
    "-bundle",
    "-undefined", "dynamic_lookup",
    "-arch", "arm64",
    `-mmacosx-version-min=${minimumMacOS}`,
    "-isysroot", toolchain.sdkPath,
    "-o", stagedAddon,
    bridgeObject,
    coreObject,
    "-framework", "Speech",
    "-framework", "AVFoundation",
    "-framework", "CoreMedia",
    "-framework", "Foundation",
  ]);

  buildStep("compile dsh-asr-apple-locale", toolchain.swiftc, [
    "-swift-version", "5",
    "-target", deploymentTarget,
    "-O",
    "-whole-module-optimization",
    "-module-name", "DshAsrAppleLocale",
    "-module-cache-path", moduleCache,
    "-sdk", toolchain.sdkPath,
    "-framework", "Speech",
    "-framework", "Foundation",
    localeCliSource,
    "-o", stagedLocaleCli,
  ]);

  await mkdir(options.out, { recursive: true });
  await copyFile(stagedAddon, addonTarget);
  await chmod(addonTarget, 0o755);
  await copyFile(stagedLocaleCli, localeCliTarget);
  await chmod(localeCliTarget, 0o755);

  const report = {
    apiVersion,
    minimumMacOS,
    addon: await describeArtifact(addonTarget),
    localeCli: await describeArtifact(localeCliTarget),
  };
  if (options.report !== undefined) {
    await mkdir(dirname(options.report), { recursive: true });
    await writeFile(options.report, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  }
  process.stdout.write(`[apple-speech] built ${addonTarget} (${report.addon.bytes} bytes, sha256 ${report.addon.sha256})\n`);
  process.stdout.write(`[apple-speech] built ${localeCliTarget} (${report.localeCli.bytes} bytes, sha256 ${report.localeCli.sha256})\n`);
  if (options.report !== undefined) process.stdout.write(`[apple-speech] report ${options.report}\n`);
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
} finally {
  await rm(scratch, { recursive: true, force: true });
}
