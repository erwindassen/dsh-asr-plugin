import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  ClosedPilotNativeReleaseError,
  materializeClosedPilotNatives,
} from "./release/closed-pilot-native.mjs";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

try {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length === 1 && args[0] !== "--legacy-only")) {
    throw new Error("usage: materialize-closed-pilot-natives.mjs [--legacy-only]");
  }
  const report = await materializeClosedPilotNatives({
    repositoryRoot,
    scope: args[0] === "--legacy-only" ? "legacy" : "all",
  });
  process.stdout.write(`${JSON.stringify(report)}\n`);
} catch (error) {
  const failure = error instanceof ClosedPilotNativeReleaseError
    ? { code: error.code, message: error.message,
      ...(error.assetId === undefined ? {} : { assetId: error.assetId }) }
    : { code: "RELEASE_BUILD_FAILED", message: error instanceof Error ? error.message : String(error) };
  process.stderr.write(`${JSON.stringify(failure)}\n`);
  process.exitCode = 1;
}
