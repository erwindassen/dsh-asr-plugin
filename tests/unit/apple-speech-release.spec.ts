import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  APPLE_SPEECH_ADDON_PATH,
  APPLE_SPEECH_DESCRIPTOR_PATH,
  APPLE_SPEECH_LOCALE_CLI_PATH,
  assertAppleSpeechDescriptorPinned,
  assertAppleSpeechQualifiedToolchain,
  appleSpeechDeveloperDir,
  descriptorFromAppleSpeechBuildReport,
  parseAppleSpeechInventory,
  readAppleSpeechInventory,
  readAppleSpeechInventoryIfPresent,
} from "../../scripts/release/apple-speech-inventory.mjs";
import { verifyPackedAppleSpeechInventory } from "../../scripts/release/closed-pilot-native.mjs";
import {
  parsePrepareArguments,
  verifyCarriedNativeAddons,
} from "../../scripts/release/prepare-apple-release.mjs";

const temporaryRoots: string[] = [];

async function temporaryRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "dsh-apple-speech-release-"));
  temporaryRoots.push(root);
  return root;
}

function sha256(content: string): string {
  return createHash("sha256").update(content).digest("hex");
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function descriptor(overrides: Record<string, unknown> = {}): any {
  return {
    schemaVersion: 1,
    apiVersion: 1,
    minimumMacOS: "26.0",
    addon: { path: APPLE_SPEECH_ADDON_PATH, sha256: sha256("addon"), bytes: 5 },
    localeCli: { path: APPLE_SPEECH_LOCALE_CLI_PATH, sha256: sha256("locale"), bytes: 6 },
    ...overrides,
  };
}


function caughtError(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  throw new Error("expected the operation to throw");
}

afterEach(async () => {
  await Promise.all(temporaryRoots.splice(0).map(async (root) => rm(root, { force: true, recursive: true })));
});

describe("Apple Speech inventory parsing", () => {
  it("accepts and freezes the exact pinned descriptor shape", () => {
    const parsed = parseAppleSpeechInventory(descriptor());
    expect(parsed).toEqual(descriptor());
    expect(Object.isFrozen(parsed)).toBe(true);
    expect(Object.isFrozen(parsed.addon)).toBe(true);
  });

  it.each([
    ["an unknown field", { note: "draft" }],
    ["a missing field", { localeCli: undefined }],
    ["a schema version other than 1", { schemaVersion: 2 }],
    ["an unsupported apiVersion", { apiVersion: 2 }],
    ["a different minimum macOS", { minimumMacOS: "15.0" }],
    ["an uppercase digest", { addon: { path: APPLE_SPEECH_ADDON_PATH, sha256: sha256("addon").toUpperCase(), bytes: 5 } }],
    ["a placeholder digest", { addon: { path: APPLE_SPEECH_ADDON_PATH, sha256: "0".repeat(63) + "z", bytes: 5 } }],
    ["zero bytes", { addon: { path: APPLE_SPEECH_ADDON_PATH, sha256: sha256("addon"), bytes: 0 } }],
    ["a negative byte length", { localeCli: { path: APPLE_SPEECH_LOCALE_CLI_PATH, sha256: sha256("locale"), bytes: -1 } }],
    ["a non-integer byte length", { localeCli: { path: APPLE_SPEECH_LOCALE_CLI_PATH, sha256: sha256("locale"), bytes: 1.5 } }],
    ["a wrong addon path", { addon: { path: "dist/apple-speech.node", sha256: sha256("addon"), bytes: 5 } }],
    ["a wrong locale CLI path", { localeCli: { path: APPLE_SPEECH_LOCALE_CLI_PATH + ".bin", sha256: sha256("locale"), bytes: 6 } }],
    ["an extra artifact field", { addon: { path: APPLE_SPEECH_ADDON_PATH, sha256: sha256("addon"), bytes: 5, extra: true } }],
  ] as const)("rejects %s", (_label, overrides) => {
    const value = { ...descriptor(), ...overrides };
    for (const [key, override] of Object.entries(overrides)) {
      if (override === undefined) delete (value as Record<string, unknown>)[key];
    }
    expect(caughtError(() => parseAppleSpeechInventory(value))).toMatchObject({
      code: "RELEASE_POLICY_MISMATCH",
      assetId: "apple-speech",
    });
  });
});

describe("Apple Speech inventory files", () => {
  it("reports a missing pin with the qualification workflow guidance", async () => {
    const root = await temporaryRoot();
    await expect(readAppleSpeechInventory(root)).rejects.toMatchObject({
      code: "RELEASE_POLICY_MISMATCH",
      assetId: "apple-speech",
      message: expect.stringContaining("qualify:apple-speech"),
    });
    await expect(readAppleSpeechInventory(root)).rejects.toMatchObject({
      message: expect.stringContaining("src/assets/apple-speech.json is missing"),
    });
    expect(await readAppleSpeechInventoryIfPresent(root)).toBeNull();
  });

  it("rejects malformed JSON in either reader", async () => {
    const root = await temporaryRoot();
    await mkdir(join(root, "src/assets"), { recursive: true });
    await writeFile(join(root, "src/assets/apple-speech.json"), "{", "utf8");
    await expect(readAppleSpeechInventory(root)).rejects.toMatchObject({
      code: "RELEASE_POLICY_MISMATCH", message: expect.stringContaining("not valid JSON"),
    });
    await expect(readAppleSpeechInventoryIfPresent(root)).rejects.toMatchObject({
      code: "RELEASE_POLICY_MISMATCH", message: expect.stringContaining("not valid JSON"),
    });
  });

  it("reads a pinned inventory when present", async () => {
    const root = await temporaryRoot();
    await mkdir(join(root, "src/assets"), { recursive: true });
    await writeFile(join(root, "src/assets/apple-speech.json"), `${JSON.stringify(descriptor(), null, 2)}\n`, "utf8");
    expect(await readAppleSpeechInventory(root)).toEqual(descriptor());
    expect(await readAppleSpeechInventoryIfPresent(root)).toEqual(descriptor());
  });

  it("rejects a malformed present inventory from the optional reader", async () => {
    const root = await temporaryRoot();
    await mkdir(join(root, "src/assets"), { recursive: true });
    await writeFile(join(root, "src/assets/apple-speech.json"), JSON.stringify({ schemaVersion: 1 }), "utf8");
    await expect(readAppleSpeechInventoryIfPresent(root)).rejects.toMatchObject({
      code: "RELEASE_POLICY_MISMATCH", assetId: "apple-speech",
    });
  });
});

describe("Apple Speech build reports and pins", () => {
  const report = () => ({
    apiVersion: 1,
    minimumMacOS: "26.0",
    addon: { path: "/tmp/out/apple-speech.node", sha256: sha256("addon"), bytes: 5 },
    localeCli: { path: "/tmp/out/dsh-asr-apple-locale", sha256: sha256("locale"), bytes: 6 },
  });

  it("maps a build report to the package-relative descriptor", () => {
    expect(descriptorFromAppleSpeechBuildReport(report())).toEqual(descriptor());
  });

  it.each([
    ["a missing report", undefined],
    ["a wrong apiVersion", { ...report(), apiVersion: 2 }],
    ["a wrong minimumMacOS", { ...report(), minimumMacOS: "15.0" }],
    ["an addon with the wrong file name", { ...report(), addon: { ...report().addon, path: "/tmp/out/libapple.dll" } }],
    ["a locale CLI with the wrong file name", { ...report(), localeCli: { ...report().localeCli, path: "/tmp/out/locales" } }],
    ["a placeholder digest", { ...report(), addon: { ...report().addon, sha256: "todo" } }],
    ["zero bytes", { ...report(), localeCli: { ...report().localeCli, bytes: 0 } }],
  ] as const)("rejects %s", (_label, value) => {
    expect(caughtError(() => descriptorFromAppleSpeechBuildReport(value))).toMatchObject({
      code: "RELEASE_BUILD_FAILED", assetId: "apple-speech",
    });
  });

  it("accepts a descriptor that matches the pinned inventory", () => {
    expect(() => assertAppleSpeechDescriptorPinned(descriptor(), descriptor())).not.toThrow();
  });

  it("rejects a rebuilt addon that differs from the pin", () => {
    const built = descriptor({
      addon: { path: APPLE_SPEECH_ADDON_PATH, sha256: sha256("rebuilt"), bytes: 5 },
    });
    expect(caughtError(() => assertAppleSpeechDescriptorPinned(built, descriptor()))).toMatchObject({
      code: "RELEASE_BINARY_MISMATCH", assetId: "apple-speech-addon",
    });
  });

  it("rejects a rebuilt locale CLI that differs from the pin", () => {
    const built = descriptor({
      localeCli: { path: APPLE_SPEECH_LOCALE_CLI_PATH, sha256: sha256("locale"), bytes: 7 },
    });
    expect(caughtError(() => assertAppleSpeechDescriptorPinned(built, descriptor()))).toMatchObject({
      code: "RELEASE_BINARY_MISMATCH", assetId: "apple-speech-locale-cli",
    });
  });

  it("rejects a changed API version even when artifact bytes match", () => {
    const built = descriptor({ apiVersion: 2 });
    expect(caughtError(() => assertAppleSpeechDescriptorPinned(built, descriptor()))).toMatchObject({
      code: "RELEASE_BINARY_MISMATCH", assetId: "apple-speech",
    });
  });
});

describe("Apple Speech qualified toolchain probe", () => {
  function run(options: { xcode?: string; sdk?: string; clang?: string; pnpm?: string; calls?: Array<{ command: string; args: readonly string[]; env: NodeJS.ProcessEnv }> } = {}) {
    return (command: string, args: readonly string[], env: NodeJS.ProcessEnv) => {
      options.calls?.push({ command, args, env });
      if (command === "/usr/bin/xcodebuild") return { status: 0, stdout: options.xcode ?? "Xcode 27.3\nBuild version 27A100\n", stderr: "" };
      if (command === "/usr/bin/xcrun" && args.includes("--show-sdk-version")) {
        return { status: 0, stdout: `${options.sdk ?? "27.3"}\n`, stderr: "" };
      }
      if (command === "/usr/bin/xcrun" && args[0] === "clang") {
        return { status: 0, stdout: options.clang ?? "Apple clang version 21.0.0 (clang-2100.0.1.1)\nTarget: arm64-apple-darwin25\n", stderr: "" };
      }
      if (command === "pnpm") return { status: 0, stdout: `${options.pnpm ?? "10.33.2"}\n`, stderr: "" };
      throw new Error(`unexpected probe ${command} ${args.join(" ")}`);
    };
  }

  const baseOptions = {
    env: { PATH: "/usr/bin" },
    platform: "darwin" as NodeJS.Platform,
    architecture: "arm64",
    nodeVersion: "24.22.3",
    developerDir: "/Applications/Xcode_27.3.app/Contents/Developer",
  };

  it("accepts the qualified darwin/arm64 toolchain", () => {
    const calls: Array<{ command: string; args: readonly string[]; env: NodeJS.ProcessEnv }> = [];
    expect(assertAppleSpeechQualifiedToolchain({ ...baseOptions, run: run({ calls }) })).toEqual({
      developerDir: "/Applications/Xcode_27.3.app/Contents/Developer",
      xcodeVersion: "27.3",
      sdkVersion: "27.3",
      appleClangVersion: "21.0.0",
      nodeVersion: "24.22.3",
      pnpmVersion: "10.33.2",
    });
    const xcodeCall = calls.find((call) => call.command === "/usr/bin/xcodebuild");
    expect(xcodeCall?.env.DEVELOPER_DIR).toBe("/Applications/Xcode_27.3.app/Contents/Developer");
  });

  it("rejects a non-Apple-Silicon host", () => {
    expect(caughtError(() => assertAppleSpeechQualifiedToolchain({ ...baseOptions, architecture: "x64", run: run() }))).toMatchObject({
      code: "RELEASE_TOOLCHAIN_UNQUALIFIED", assetId: "apple-speech", message: expect.stringContaining("darwin/x64"),
    });
    expect(caughtError(() => assertAppleSpeechQualifiedToolchain({ ...baseOptions, platform: "linux", run: run() }))).toMatchObject({
      code: "RELEASE_TOOLCHAIN_UNQUALIFIED", message: expect.stringContaining("linux/arm64"),
    });
  });

  it("rejects a Node version other than the qualified one", () => {
    expect(caughtError(() => assertAppleSpeechQualifiedToolchain({ ...baseOptions, nodeVersion: "24.24.0", run: run() }))).toMatchObject({
      code: "RELEASE_TOOLCHAIN_UNQUALIFIED", message: expect.stringContaining("Node 24.22.3"),
    });
  });

  it.each([
    ["xcode", { xcode: "Xcode 26.0.1\nBuild version 26A\n" }, "Xcode 26.0.1"],
    ["SDK", { sdk: "26.0" }, "macOS SDK 26.0"],
    ["Apple clang", { clang: "Apple clang version 17.0.0 (clang-1700.0.13.3)\n" }, "Apple clang 17.0.0"],
    ["pnpm", { pnpm: "10.33.1" }, "pnpm 10.33.1"],
  ] as const)("rejects an unqualified %s", (_label, options, found) => {
    expect(caughtError(() => assertAppleSpeechQualifiedToolchain({ ...baseOptions, run: run(options) }))).toMatchObject({
      code: "RELEASE_TOOLCHAIN_UNQUALIFIED",
      assetId: "apple-speech",
      message: expect.stringContaining(found),
    });
  });

  it("rejects an unrecognised probe output rather than guessing a version", () => {
    expect(caughtError(() => assertAppleSpeechQualifiedToolchain({ ...baseOptions, run: run({ xcode: "command not found\n" }) }))).toMatchObject({
      code: "RELEASE_TOOLCHAIN_UNQUALIFIED", message: expect.stringContaining("Xcode unknown"),
    });
  });

  it("rejects a failing probe", () => {
    const failing = (command: string) => {
      if (command === "/usr/bin/xcrun") return { status: 1, stdout: "", stderr: "xcode-select: error\n" };
      return { status: 0, stdout: command === "pnpm" ? "10.33.2\n" : "Xcode 27.3\n", stderr: "" };
    };
    expect(caughtError(() => assertAppleSpeechQualifiedToolchain({ ...baseOptions, run: failing }))).toMatchObject({
      code: "RELEASE_TOOLCHAIN_UNQUALIFIED", message: expect.stringContaining("xcode-select: error"),
    });
  });

  it("prefers DSH_APPLE_SPEECH_DEVELOPER_DIR over DEVELOPER_DIR", () => {
    expect(appleSpeechDeveloperDir({})).toBe("/Applications/Xcode.app/Contents/Developer");
    expect(appleSpeechDeveloperDir({ DEVELOPER_DIR: "/Applications/Xcode_26.0.1.app/Contents/Developer" })).toBe("/Applications/Xcode_26.0.1.app/Contents/Developer");
    expect(appleSpeechDeveloperDir({
      DEVELOPER_DIR: "/Applications/Xcode_26.0.1.app/Contents/Developer",
      DSH_APPLE_SPEECH_DEVELOPER_DIR: "/Applications/Xcode_27.3.app/Contents/Developer",
    })).toBe("/Applications/Xcode_27.3.app/Contents/Developer");
  });
});

describe("packed Apple Speech inventory gate", () => {
  const packedPaths = [APPLE_SPEECH_DESCRIPTOR_PATH, APPLE_SPEECH_ADDON_PATH, APPLE_SPEECH_LOCALE_CLI_PATH];

  async function fixture(): Promise<string> {
    const root = await temporaryRoot();
    await mkdir(join(root, "dist/assets"), { recursive: true });
    await mkdir(join(root, "dist/native/darwin-arm64"), { recursive: true });
    await writeFile(join(root, APPLE_SPEECH_DESCRIPTOR_PATH), `${JSON.stringify(descriptor(), null, 2)}\n`, "utf8");
    await writeFile(join(root, APPLE_SPEECH_ADDON_PATH), "addon", "utf8");
    await writeFile(join(root, APPLE_SPEECH_LOCALE_CLI_PATH), "locale", "utf8");
    return root;
  }

  it("accepts a package whose descriptor and artifact bytes match the pins", async () => {
    const root = await fixture();
    const result = await verifyPackedAppleSpeechInventory({ repositoryRoot: root, packedPaths, inventory: descriptor() });
    expect(result.assets).toEqual([
      { path: APPLE_SPEECH_ADDON_PATH, byteLength: 5, sha256: sha256("addon") },
      { path: APPLE_SPEECH_LOCALE_CLI_PATH, byteLength: 6, sha256: sha256("locale") },
    ]);
  });

  it("rejects a package missing the runtime descriptor member", async () => {
    const root = await fixture();
    await expect(verifyPackedAppleSpeechInventory({
      repositoryRoot: root,
      packedPaths: packedPaths.filter((path) => path !== APPLE_SPEECH_DESCRIPTOR_PATH),
      inventory: descriptor(),
    })).rejects.toMatchObject({
      code: "RELEASE_PACK_INVALID", assetId: "apple-speech",
      message: expect.stringContaining(APPLE_SPEECH_DESCRIPTOR_PATH),
    });
  });

  it("rejects a descriptor that differs from the pinned inventory", async () => {
    const root = await fixture();
    const other = descriptor({ addon: { path: APPLE_SPEECH_ADDON_PATH, sha256: sha256("newer"), bytes: 5 } });
    await writeFile(join(root, APPLE_SPEECH_DESCRIPTOR_PATH), `${JSON.stringify(other)}\n`, "utf8");
    await expect(verifyPackedAppleSpeechInventory({ repositoryRoot: root, packedPaths, inventory: descriptor() })).rejects.toMatchObject({
      code: "RELEASE_PACK_INVALID", assetId: "apple-speech",
      message: expect.stringContaining("differs from the pinned inventory"),
    });
  });

  it("rejects a descriptor that is not a valid pin", async () => {
    const root = await fixture();
    await writeFile(join(root, APPLE_SPEECH_DESCRIPTOR_PATH), "{ not json", "utf8");
    await expect(verifyPackedAppleSpeechInventory({ repositoryRoot: root, packedPaths, inventory: descriptor() })).rejects.toMatchObject({
      code: "RELEASE_PACK_INVALID", assetId: "apple-speech",
    });
  });

  it("rejects addon bytes that differ from the pin", async () => {
    const root = await fixture();
    await writeFile(join(root, APPLE_SPEECH_ADDON_PATH), "other", "utf8");
    await expect(verifyPackedAppleSpeechInventory({ repositoryRoot: root, packedPaths, inventory: descriptor() })).rejects.toMatchObject({
      code: "RELEASE_PACK_INVALID", assetId: "apple-speech-addon",
    });
  });

  it("rejects locale CLI bytes that differ from the pin", async () => {
    const root = await fixture();
    await writeFile(join(root, APPLE_SPEECH_LOCALE_CLI_PATH), "other!", "utf8");
    await expect(verifyPackedAppleSpeechInventory({ repositoryRoot: root, packedPaths, inventory: descriptor() })).rejects.toMatchObject({
      code: "RELEASE_PACK_INVALID", assetId: "apple-speech-locale-cli",
    });
  });

  it("rejects a package missing a pinned Apple artifact", async () => {
    const root = await fixture();
    await rm(join(root, APPLE_SPEECH_LOCALE_CLI_PATH));
    await expect(verifyPackedAppleSpeechInventory({ repositoryRoot: root, packedPaths, inventory: descriptor() })).rejects.toMatchObject({
      code: "RELEASE_PACK_INVALID", assetId: "apple-speech-locale-cli",
    });
  });
});

describe("prepare Apple release argument parsing", () => {
  it("accepts the three required options in any order", () => {
    expect(parsePrepareArguments(["--version", "0.2.0-fork.3", "--out", "/tmp/out", "--previous", "/tmp/previous"])).toEqual({
      version: "0.2.0-fork.3", out: "/tmp/out", previous: "/tmp/previous",
    });
  });

  it.each([
    [[], /usage|missing/u],
    [["--out", "/tmp/out"], /missing required argument: --previous/u],
    [["--previous", "/tmp/prev", "--out", "/tmp/out"], /missing required argument: --version/u],
    [["--unknown", "x"], /usage/u],
    [["--out"], /usage/u],
    [["--out", "/tmp/out", "--out", "/tmp/out2"], /duplicate argument/u],
    [["--out", ""], /usage/u],
  ] as const)("rejects %j", (argv, pattern) => {
    expect(() => parsePrepareArguments([...argv])).toThrowError(pattern);
  });
});

describe("carried legacy native addons", () => {
  it("rejects a previous payload missing the carried addons", async () => {
    const root = await temporaryRoot();
    await expect(verifyCarriedNativeAddons(root)).rejects.toMatchObject({
      code: "RELEASE_BINARY_MISMATCH", assetId: "fbank-native",
      message: expect.stringContaining("previous release payload is missing"),
    });
  });

  it("rejects a previous payload whose carried addon differs from the recorded pin", async () => {
    const root = await temporaryRoot();
    await mkdir(join(root, "dist/native/darwin-arm64"), { recursive: true });
    const text = "not the pinned fbank";
    await writeFile(join(root, "dist/native/darwin-arm64/fbank.node"), text, "utf8");
    let caught: unknown;
    try {
      await verifyCarriedNativeAddons(root);
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({ code: "RELEASE_BINARY_MISMATCH" });
    expect((caught as { assetId?: string }).assetId).toBe("fbank-native");
  });

  it("rejects a carried addon that is a symbolic link instead of a regular file", async () => {
    const root = await temporaryRoot();
    await mkdir(join(root, "dist/native/darwin-arm64"), { recursive: true });
    const { symlink } = await import("node:fs/promises");
    await writeFile(join(root, "elsewhere.node"), "not fbank", "utf8");
    await symlink(join(root, "elsewhere.node"), join(root, "dist/native/darwin-arm64/fbank.node"));
    await expect(verifyCarriedNativeAddons(root)).rejects.toMatchObject({
      code: "RELEASE_BINARY_MISMATCH",
      message: expect.stringContaining("is not a regular file"),
    });
  });

  it("checks fbank before hcluster", async () => {
    const root = await temporaryRoot();
    await mkdir(join(root, "dist/native/darwin-arm64"), { recursive: true });
    await expect(verifyCarriedNativeAddons(root)).rejects.toMatchObject({ assetId: "fbank-native" });
    await writeFile(join(root, "dist/native/darwin-arm64/fbank.node"), "fbank placeholder", "utf8");
    await expect(verifyCarriedNativeAddons(root)).rejects.toMatchObject({ assetId: "fbank-native" });
  });
});

describe("Apple Speech release workflow wiring", () => {
  const root = new URL("../../", import.meta.url);
  const read = async (path: string) => readFile(new URL(path, root), "utf8");

  it("publishes from the xcode-27 runner with Xcode 27.3 and the carry + prepare flow", async () => {
    const workflow = await read(".github/workflows/fork-release.yml");
    expect(workflow).toContain("runs-on: xcode-27");
    expect(workflow).toContain("DEVELOPER_DIR: /Applications/Xcode_27.3.app/Contents/Developer");
    expect(workflow).not.toContain("build:closed-pilot\n");
    expect(workflow).not.toContain("pnpm run build:closed-pilot");
    expect(workflow).toContain("prepare-apple-release.mjs");
    expect(workflow).toContain('--previous "$previous"');
    expect(workflow).toContain('--out "$RUNNER_TEMP/release"');
    expect(workflow).toContain('--version "$RELEASE_VERSION"');
    expect(workflow).toContain("git fetch --quiet origin \"release/desktop:refs/remotes/origin/release/desktop\"");
    expect(workflow).toContain('git archive refs/remotes/origin/release/desktop | tar -x -C "$previous"');
  });

  it("keeps the legacy CI path on the legacy payload scope", async () => {
    const workflow = await read(".github/workflows/ci.yml");
    expect(workflow).toContain("run: pnpm run build:closed-pilot:legacy");
    expect(workflow).toContain("run: pnpm run pack:release:legacy");
    expect(workflow).not.toContain("pnpm run build:closed-pilot\n");
    expect(workflow).toContain("xcode-27");
  });

  it("qualifies with two builds on the xcode-27 runner and never publishes", async () => {
    const workflow = await read(".github/workflows/apple-speech-qualification.yml");
    expect(workflow).toContain("runs-on: xcode-27");
    expect(workflow).toContain("DEVELOPER_DIR: /Applications/Xcode_27.3.app/Contents/Developer");
    expect(workflow).toContain("scripts/release/apple-speech-qualify.mjs");
    expect(workflow).toContain("upload-artifact@");
    expect(workflow).toContain("apple-speech-qualification.json");
    expect(workflow).not.toContain("git push");
    expect(workflow).not.toContain("npm publish");
  });

  it("declares the qualification scripts and keeps build:closed-pilot complete", async () => {
    const pkg = JSON.parse(await read("package.json")) as { scripts: Record<string, string> };
    expect(pkg.scripts["qualify:apple-speech"]).toBe("node scripts/release/apple-speech-qualify.mjs");
    expect(pkg.scripts["prepare:apple-release"]).toBe("node scripts/release/prepare-apple-release.mjs");
    expect(pkg.scripts["build:apple-speech"]).toBe("node scripts/release/apple-speech-inventory.mjs build");
    expect(pkg.scripts["verify:apple-speech"]).toBe("node scripts/release/apple-speech-inventory.mjs verify");
    expect(pkg.scripts["build:closed-pilot"]).toContain("scripts/materialize-closed-pilot-natives.mjs");
    expect(pkg.scripts["build:closed-pilot"]).toContain("scripts/verify-closed-pilot-pack.mjs");
    expect(pkg.scripts["build:closed-pilot:legacy"]).toContain("--legacy-only");
    expect(pkg.scripts["build:closed-pilot:legacy"]).toContain("--scope legacy");
    expect(pkg.scripts["pack:release:legacy"]).toContain("DSH_CLOSED_PILOT_SCOPE=legacy");
  });
});
