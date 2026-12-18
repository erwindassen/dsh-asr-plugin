import { copyFile, mkdir, stat, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  readSupplyChainManifest,
  renderThirdPartyNotices,
} from "../dist/assets/supply-chain.js";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const runtimeManifestPath = resolve(repositoryRoot, "src/assets/manifest.json");
const supplyChainPath = resolve(repositoryRoot, "src/assets/supply-chain.json");
const assetDestination = resolve(repositoryRoot, "dist/assets");
const noticeDestination = resolve(repositoryRoot, "dist/THIRD_PARTY_NOTICES.md");
// The pinned Apple Speech descriptor is supplied by release engineering. Local
// builds without it must still assemble; the runtime then reports the missing
// descriptor as unavailable instead of failing the whole build.
const appleSpeechDescriptorPath = resolve(repositoryRoot, "src/assets/apple-speech.json");
const hasAppleSpeechDescriptor = await stat(appleSpeechDescriptorPath).then(
  info => info.isFile(),
  () => false,
);

await mkdir(assetDestination, { recursive: true });
await Promise.all([
  copyFile(runtimeManifestPath, resolve(assetDestination, "manifest.json")),
  copyFile(supplyChainPath, resolve(assetDestination, "supply-chain.json")),
  copyFile(resolve(repositoryRoot, "LICENSE"), resolve(repositoryRoot, "dist/LICENSE")),
  ...(hasAppleSpeechDescriptor
    ? [copyFile(appleSpeechDescriptorPath, resolve(assetDestination, "apple-speech.json"))]
    : []),
]);
const manifest = await readSupplyChainManifest({ runtimeManifestPath, supplyChainPath });
await writeFile(noticeDestination, renderThirdPartyNotices(manifest), "utf8");
