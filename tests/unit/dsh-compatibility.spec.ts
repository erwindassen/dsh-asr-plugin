import { readFileSync } from "node:fs";
import { evaluatePluginCompatibility } from "@deepseek-ai/dsh-app-boot";
import { describe, expect, it } from "vitest";

const manifest = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));

describe("DSH host admission", () => {
  it.each([
    "0.3.0-rc.2", "0.3.0-rc.3", "0.3.0", "0.3.1-rc.1", "0.3.1",
  ])("admits supported DSH 0.3 host %s without exemptions", runtime => {
    expect(evaluatePluginCompatibility(manifest, {}, runtime)).toBeUndefined();
    // Hosts without engines.dsh decide from peers; keep both declarations aligned.
    const { engines: _engines, ...peerManifest } = manifest;
    expect(evaluatePluginCompatibility(peerManifest, {}, runtime)).toBeUndefined();
  });

  it.each([
    "0.2.3", "0.2.4", "0.3.0-alpha.1", "0.3.0-rc.1", "0.4.0-rc.1", "0.4.0", "0.4.1",
  ])("keeps host %s outside the declared contract", runtime => {
    expect(evaluatePluginCompatibility(manifest, {}, runtime)).toMatchObject({
      runtimeVersion: runtime, exempted: false,
      requirements: { "engines.dsh": manifest.engines.dsh },
    });
    const { engines: _engines, ...peerManifest } = manifest;
    expect(evaluatePluginCompatibility(peerManifest, {}, runtime)).toMatchObject({ runtimeVersion: runtime, exempted: false });
  });
});
