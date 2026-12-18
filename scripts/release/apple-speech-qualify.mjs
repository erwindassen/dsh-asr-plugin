#!/usr/bin/env node
/**
 * Apple Speech qualification on a qualified host (Xcode 27.3, Node 24.22.3,
 * pnpm 10.33.2). Builds the addon and locale CLI twice in independent clean
 * directories, requires byte-identical output, runs the runtime smoke
 * (`describe()` and `locales --json`), and compares the result with the pins in
 * `src/assets/apple-speech.json`.
 *
 * Usage:
 *   pnpm run qualify:apple-speech                                # default output dir
 *   node scripts/release/apple-speech-qualify.mjs --output <dir>
 *
 * When no pin exists yet the script reports `status: "candidate"` and writes
 * the descriptor to `<out>/apple-speech.json`; that file is recorded as
 * `src/assets/apple-speech.json` after manual review. When a pin exists a
 * mismatch fails with RELEASE_BINARY_MISMATCH and the candidate is still
 * written for comparison. Exit code is 0 for both `candidate` and `qualified`.
 */

import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  assertAppleSpeechDescriptorPinned,
  assertAppleSpeechQualifiedToolchain,
  descriptorFromAppleSpeechBuildReport,
  readAppleSpeechInventoryIfPresent,
  runAppleSpeechBuild,
  verifyAppleSpeechArtifacts,
} from "./apple-speech-inventory.mjs";
import { ClosedPilotNativeReleaseError } from "./closed-pilot-native-error.mjs";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

function parseArguments(argv) {
  let output;
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--output" || argument === "-o") {
      const value = argv[index + 1];
      if (value === undefined || value.length === 0) {
        throw new Error("usage: apple-speech-qualify.mjs [--output <dir>]");
      }
      output = value;
      index += 1;
      continue;
    }
    throw new Error("usage: apple-speech-qualify.mjs [--output <dir>]");
  }
  return { output: output ?? join(tmpdir(), "dsh-apple-speech-qualification") };
}

function columns(descriptor) {
  return [
    {
      artifact: "addon",
      path: descriptor.addon.path,
      bytes: descriptor.addon.bytes,
      sha256: descriptor.addon.sha256,
    },
    {
      artifact: "localeCli",
      path: descriptor.localeCli.path,
      bytes: descriptor.localeCli.bytes,
      sha256: descriptor.localeCli.sha256,
    },
  ];
}

async function buildOnce(label) {
  const directory = await mkdtemp(join(tmpdir(), `dsh-apple-speech-qualify-${label}-`));
  const reportPath = join(directory, "report.json");
  try {
    const report = await runAppleSpeechBuild({
      repositoryRoot,
      outputDirectory: directory,
      reportPath,
    });
    return {
      directory,
      reportPath,
      descriptor: descriptorFromAppleSpeechBuildReport(report),
      reportText: await readFile(reportPath, "utf8"),
    };
  } catch (error) {
    await rm(directory, { force: true, recursive: true });
    throw error;
  }
}

async function main() {
  const options = parseArguments(process.argv.slice(2));
  const outputDirectory = resolve(options.output);
  const toolchain = assertAppleSpeechQualifiedToolchain();
  const builds = [];
  try {
    for (const label of ["first", "second"]) {
      process.stderr.write(`qualify: building Apple Speech artifacts (${label} build)\n`);
      builds.push(await buildOnce(label));
    }
    const [first, second] = builds;
    if (JSON.stringify(first.descriptor) !== JSON.stringify(second.descriptor)) {
      throw new ClosedPilotNativeReleaseError(
        "RELEASE_BINARY_MISMATCH",
        "two independent Apple Speech builds did not reproduce identical artifacts",
        { assetId: "apple-speech" },
      );
    }
    const candidate = second.descriptor;
    const verified = await verifyAppleSpeechArtifacts({
      addonPath: join(second.directory, "apple-speech.node"),
      localeCliPath: join(second.directory, "dsh-asr-apple-locale"),
      inventory: candidate,
    });
    await mkdir(outputDirectory, { recursive: true });
    const candidatePath = join(outputDirectory, "apple-speech.json");
    await writeFile(candidatePath, `${JSON.stringify(candidate, null, 2)}\n`, "utf8");
    const pins = await readAppleSpeechInventoryIfPresent(repositoryRoot);
    let status;
    if (pins === null) {
      status = "candidate";
    } else {
      assertAppleSpeechDescriptorPinned(candidate, pins);
      status = "qualified";
    }
    const report = {
      status,
      pins: pins === null ? "missing" : "match",
      descriptor: candidate,
      candidatePath,
      toolchain,
      smoke: verified.smoke,
      artifacts: columns(candidate),
      builds: { identical: true, count: 2 },
    };
    await writeFile(join(outputDirectory, "qualification.json"), `${JSON.stringify(report, null, 2)}\n`, "utf8");
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    if (status === "candidate") {
      process.stderr.write(
        `qualify: no pin recorded yet. Review ${candidatePath} and save it as src/assets/apple-speech.json, then rerun pnpm run qualify:apple-speech to confirm "qualified".\n`,
      );
    } else {
      process.stderr.write("qualify: artifacts match src/assets/apple-speech.json (status qualified).\n");
    }
  } finally {
    await Promise.all(builds.map((build) => rm(build.directory, { force: true, recursive: true })));
  }
}

try {
  await main();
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
