import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  SubprocessCollectedOutputs,
  SubprocessHandle,
  SubprocessOutcome,
  SubprocessSpawnSpec,
} from "@deepseek-ai/dsh-subprocess";
import { afterEach, describe, expect, it } from "vitest";
import {
  AppleSpeechRuntimeError,
  createAppleSpeechRuntimeProbe,
  meetsMinimumMacOS,
  parseAppleLocaleInventory,
  probeAppleSpeechRuntime,
  readAppleSpeechDescriptor,
  runAppleLocaleCli,
} from "../../src/apple-speech/runtime-descriptor.js";

const sha256 = (value: Buffer | string) => createHash("sha256").update(value).digest("hex");
const ADDON_PATH = "dist/native/darwin-arm64/apple-speech.node";
const CLI_PATH = "dist/native/darwin-arm64/dsh-asr-apple-locale";
const ADDON_BYTES = Buffer.from("pinned apple speech addon bytes");
const CLI_BYTES = Buffer.from("#!/bin/sh\n# pinned locale cli");
const LISTING = {
  osVersion: "26.0",
  osBuild: "25A123",
  supported: ["en_US", "zh_CN"],
  installed: ["en_US"],
};

const temporaryDirectories: string[] = [];
afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { force: true, recursive: true })));
});

interface FakeOptions {
  readonly stdout?: string;
  readonly stderr?: string;
  readonly exitCode?: number | null;
  readonly signal?: NodeJS.Signals | null;
  readonly timeout?: boolean;
  readonly gate?: Promise<void>;
  readonly spawnError?: Error;
}

function collected(text: string) {
  return { readFrom: () => ({ bytes: text.length, lossy: false, nextOffset: text.length, text }) };
}

function fakeSubprocess(options: FakeOptions = {}) {
  const specs: SubprocessSpawnSpec[] = [];
  let terminated = 0;
  const service = {
    spawn(spec: SubprocessSpawnSpec): SubprocessHandle {
      specs.push(spec);
      if (options.spawnError !== undefined) throw options.spawnError;
      const outcome: SubprocessOutcome = { exitCode: options.exitCode ?? 0, signal: options.signal ?? null };
      return {
        collected: {
          stdout: collected(options.stdout ?? ""),
          stderr: collected(options.stderr ?? ""),
        } as unknown as SubprocessCollectedOutputs,
        done: (async () => {
          if (options.gate !== undefined) await options.gate;
          return outcome;
        })(),
        terminate() { terminated += 1; },
        async waitForExit() {
          if (options.gate !== undefined) await options.gate;
          return options.timeout !== true;
        },
      } as unknown as SubprocessHandle;
    },
  };
  return { specs, service, terminated: () => terminated };
}

async function fixture(): Promise<{
  root: string;
  descriptorPath: string;
  descriptor: {
    schemaVersion: number; apiVersion: number; minimumMacOS: string;
    addon: { path: string; sha256: string; bytes: number };
    localeCli: { path: string; sha256: string; bytes: number };
  };
}> {
  const root = await mkdtemp(join(tmpdir(), "dsh-apple-speech-runtime-"));
  temporaryDirectories.push(root);
  await mkdir(join(root, "dist/assets"), { recursive: true });
  await mkdir(join(root, "dist/native/darwin-arm64"), { recursive: true });
  await writeFile(join(root, ADDON_PATH), ADDON_BYTES);
  await writeFile(join(root, CLI_PATH), CLI_BYTES);
  const descriptor = {
    schemaVersion: 1,
    apiVersion: 1,
    minimumMacOS: "26.0",
    addon: { path: ADDON_PATH, sha256: sha256(ADDON_BYTES), bytes: ADDON_BYTES.length },
    localeCli: { path: CLI_PATH, sha256: sha256(CLI_BYTES), bytes: CLI_BYTES.length },
  };
  const descriptorPath = join(root, "dist/assets/apple-speech.json");
  await writeFile(descriptorPath, JSON.stringify(descriptor));
  return { root, descriptorPath, descriptor };
}

describe("probeAppleSpeechRuntime", () => {
  it("reports a verified runtime and its locale inventory", async () => {
    const { root, descriptor } = await fixture();
    const fake = fakeSubprocess({ stdout: JSON.stringify(LISTING) });
    const result = await probeAppleSpeechRuntime({ subprocess: fake.service, packageRoot: root });
    expect(result).toEqual({
      available: true,
      osVersion: "26.0",
      osBuild: "25A123",
      supported: ["en_US", "zh_CN"],
      installed: ["en_US"],
      addonSha256: descriptor.addon.sha256,
    });
    expect(fake.specs).toHaveLength(1);
    expect(fake.specs[0]!.argv).toEqual([join(root, CLI_PATH), "locales", "--json"]);
    expect(fake.specs[0]!.cwd).toBe(root);
    expect(fake.specs[0]!.stdio.stdin).toBe("ignore");
    expect(fake.specs[0]!.stdio.stdout).toEqual({ maxBytes: 64 * 1_024 });
    expect(fake.terminated()).toBe(0);
  });

  it("reads a custom descriptor path", async () => {
    const { root, descriptor } = await fixture();
    const custom = join(root, "custom-apple-speech.json");
    await writeFile(custom, JSON.stringify(descriptor));
    const fake = fakeSubprocess({ stdout: JSON.stringify(LISTING) });
    const result = await probeAppleSpeechRuntime({
      subprocess: fake.service, packageRoot: root, descriptorPath: custom,
    });
    expect(result.available).toBe(true);
  });

  it("treats an absent descriptor as not ready without spawning", async () => {
    const { root, descriptorPath } = await fixture();
    await rm(descriptorPath);
    const fake = fakeSubprocess({ stdout: JSON.stringify(LISTING) });
    const result = await probeAppleSpeechRuntime({ subprocess: fake.service, packageRoot: root });
    expect(result).toMatchObject({ available: false, reason: "DESCRIPTOR_MISSING", supported: [], installed: [] });
    expect(fake.specs).toHaveLength(0);
  });

  it("treats malformed, unsupported or incomplete descriptors as invalid", async () => {
    const { root, descriptorPath, descriptor } = await fixture();
    const fake = fakeSubprocess({ stdout: JSON.stringify(LISTING) });
    for (const raw of ["{not json", JSON.stringify({ ...descriptor, schemaVersion: 2 }),
      JSON.stringify({ ...descriptor, minimumMacOS: "26" }),
      JSON.stringify({ ...descriptor, addon: { ...descriptor.addon, path: "../escape.node" } }),
      JSON.stringify({ ...descriptor, localeCli: undefined })]) {
      await writeFile(descriptorPath, raw);
      const result = await probeAppleSpeechRuntime({ subprocess: fake.service, packageRoot: root });
      expect(result).toMatchObject({ available: false, reason: "DESCRIPTOR_INVALID" });
    }
    expect(fake.specs).toHaveLength(0);
  });

  it("treats placeholder pins as not ready", async () => {
    const { root, descriptorPath, descriptor } = await fixture();
    const fake = fakeSubprocess({ stdout: JSON.stringify(LISTING) });
    await writeFile(descriptorPath, JSON.stringify({
      ...descriptor, addon: { ...descriptor.addon, sha256: "REPLACE_WITH_SHA256" },
    }));
    expect(await probeAppleSpeechRuntime({ subprocess: fake.service, packageRoot: root }))
      .toMatchObject({ available: false, reason: "ADDON_UNPINNED" });
    await writeFile(descriptorPath, JSON.stringify({
      ...descriptor, localeCli: { ...descriptor.localeCli, sha256: "0".repeat(64) },
    }));
    expect(await probeAppleSpeechRuntime({ subprocess: fake.service, packageRoot: root }))
      .toMatchObject({ available: false, reason: "LOCALE_CLI_HASH_MISMATCH" });
    await writeFile(descriptorPath, JSON.stringify(descriptor));
    expect(fake.specs).toHaveLength(0);
  });

  it("rejects a missing, wrong-size or tampered addon", async () => {
    const { root, descriptor } = await fixture();
    const fake = fakeSubprocess({ stdout: JSON.stringify(LISTING) });
    await writeFile(join(root, ADDON_PATH), Buffer.concat([ADDON_BYTES, Buffer.from("x")]));
    expect(await probeAppleSpeechRuntime({ subprocess: fake.service, packageRoot: root }))
      .toMatchObject({ available: false, reason: "ADDON_SIZE_MISMATCH" });
    await writeFile(join(root, ADDON_PATH), Buffer.alloc(ADDON_BYTES.length, 0x61));
    expect(await probeAppleSpeechRuntime({ subprocess: fake.service, packageRoot: root }))
      .toMatchObject({ available: false, reason: "ADDON_HASH_MISMATCH" });
    await rm(join(root, ADDON_PATH));
    expect(await probeAppleSpeechRuntime({ subprocess: fake.service, packageRoot: root }))
      .toMatchObject({ available: false, reason: "ADDON_MISSING" });
    expect(fake.specs).toHaveLength(0);
    expect(descriptor.addon.path).toBe(ADDON_PATH);
  });

  it("rejects a missing, unpinned or tampered locale CLI", async () => {
    const { root, descriptorPath, descriptor } = await fixture();
    const fake = fakeSubprocess({ stdout: JSON.stringify(LISTING) });
    await writeFile(join(root, CLI_PATH), Buffer.alloc(CLI_BYTES.length, 0x61));
    expect(await probeAppleSpeechRuntime({ subprocess: fake.service, packageRoot: root }))
      .toMatchObject({ available: false, reason: "LOCALE_CLI_HASH_MISMATCH" });
    await rm(join(root, CLI_PATH));
    expect(await probeAppleSpeechRuntime({ subprocess: fake.service, packageRoot: root }))
      .toMatchObject({ available: false, reason: "LOCALE_CLI_MISSING" });
    await writeFile(join(root, CLI_PATH), CLI_BYTES);
    await writeFile(descriptorPath, JSON.stringify({
      ...descriptor, localeCli: { ...descriptor.localeCli, sha256: "placeholder" },
    }));
    expect(await probeAppleSpeechRuntime({ subprocess: fake.service, packageRoot: root }))
      .toMatchObject({ available: false, reason: "LOCALE_CLI_UNPINNED" });
    expect(fake.specs).toHaveLength(0);
  });

  it("reports a failing locale CLI as not ready", async () => {
    const { root } = await fixture();
    const failed = await probeAppleSpeechRuntime({
      subprocess: fakeSubprocess({ stderr: "nope", exitCode: 2 }).service, packageRoot: root,
    });
    expect(failed).toMatchObject({ available: false, reason: "LOCALE_CLI_FAILED", addonSha256: null });
    const signalled = await probeAppleSpeechRuntime({
      subprocess: fakeSubprocess({ exitCode: null, signal: "SIGKILL" }).service, packageRoot: root,
    });
    expect(signalled).toMatchObject({ available: false, reason: "LOCALE_CLI_FAILED" });
  });

  it("reports a timeout or spawn failure without throwing", async () => {
    const { root } = await fixture();
    const timedOut = await probeAppleSpeechRuntime({
      subprocess: fakeSubprocess({ timeout: true }).service, packageRoot: root, timeoutMs: 5,
    });
    expect(timedOut).toMatchObject({ available: false, reason: "LOCALE_CLI_TIMEOUT" });
    const failedToSpawn = await probeAppleSpeechRuntime({
      subprocess: fakeSubprocess({ spawnError: new Error("spawn failed") }).service, packageRoot: root,
    });
    expect(failedToSpawn).toMatchObject({ available: false, reason: "LOCALE_CLI_FAILED" });
  });

  it("rejects malformed locale inventories", async () => {
    const { root } = await fixture();
    const fake = fakeSubprocess({ stdout: "not json" });
    expect(await probeAppleSpeechRuntime({ subprocess: fake.service, packageRoot: root }))
      .toMatchObject({ available: false, reason: "LOCALE_CLI_INVALID_OUTPUT" });
    for (const payload of [
      { ...LISTING, installed: ["ja_JP"] },
      { ...LISTING, supported: [] },
      { ...LISTING, osVersion: "abc" },
      { ...LISTING, osBuild: "" },
      { ...LISTING, supported: ["en_US", "en_US"] },
    ]) {
      const invalid = fakeSubprocess({ stdout: JSON.stringify(payload) });
      expect(await probeAppleSpeechRuntime({ subprocess: invalid.service, packageRoot: root }))
        .toMatchObject({ available: false, reason: "LOCALE_CLI_INVALID_OUTPUT" });
    }
  });

  it("reports an OS below the descriptor minimum as unsupported with its inventory", async () => {
    const { root, descriptorPath, descriptor } = await fixture();
    await writeFile(descriptorPath, JSON.stringify({ ...descriptor, minimumMacOS: "26.1" }));
    const fake = fakeSubprocess({ stdout: JSON.stringify(LISTING) });
    const result = await probeAppleSpeechRuntime({ subprocess: fake.service, packageRoot: root });
    expect(result).toMatchObject({
      available: false,
      reason: "OS_UNSUPPORTED",
      osVersion: "26.0",
      osBuild: "25A123",
      supported: ["en_US", "zh_CN"],
      installed: ["en_US"],
    });
    expect(result.addonSha256).toBe(descriptor.addon.sha256);
  });

  it("accepts the minimum OS and later patch releases", async () => {
    for (const [osVersion, minimumMacOS] of [["26.0", "26.0"], ["26.0.1", "26.0"], ["26.1", "26.0"], ["27.0", "26.0"]]) {
      expect(meetsMinimumMacOS(osVersion!, minimumMacOS!)).toBe(true);
    }
    for (const [osVersion, minimumMacOS] of [["25.9", "26.0"], ["26.0", "26.0.1"], ["15.7.2", "26.0"]]) {
      expect(meetsMinimumMacOS(osVersion!, minimumMacOS!)).toBe(false);
    }
  });

  it("returns PROBE_ABORTED for an already aborted request", async () => {
    const { root } = await fixture();
    const fake = fakeSubprocess({ stdout: JSON.stringify(LISTING) });
    const controller = new AbortController();
    controller.abort();
    expect(await probeAppleSpeechRuntime({ subprocess: fake.service, packageRoot: root, signal: controller.signal }))
      .toMatchObject({ available: false, reason: "PROBE_ABORTED" });
    expect(fake.specs).toHaveLength(0);
  });
});

describe("createAppleSpeechRuntimeProbe", () => {
  it("caches a result for its TTL, supports refresh and invalidate", async () => {
    const { root } = await fixture();
    const fake = fakeSubprocess({ stdout: JSON.stringify(LISTING) });
    const probe = createAppleSpeechRuntimeProbe({ subprocess: fake.service, packageRoot: root, cacheTtlMs: 60_000 });
    const first = await probe.probe();
    const second = await probe.probe();
    expect(second).toBe(first);
    expect(fake.specs).toHaveLength(1);
    await probe.probe({ refresh: true });
    expect(fake.specs).toHaveLength(2);
    probe.invalidate();
    await probe.probe();
    expect(fake.specs).toHaveLength(3);
  });

  it("caches negative results too", async () => {
    const { root } = await fixture();
    const fake = fakeSubprocess({ stdout: JSON.stringify(LISTING) });
    const probe = createAppleSpeechRuntimeProbe({ subprocess: fake.service, packageRoot: root });
    expect((await probe.probe()).available).toBe(true);
    await rm(join(root, ADDON_PATH));
    probe.invalidate();
    expect(await probe.probe()).toMatchObject({ available: false, reason: "ADDON_MISSING" });
    expect(await probe.probe()).toMatchObject({ available: false, reason: "ADDON_MISSING" });
    expect(fake.specs).toHaveLength(1);
  });

  it("coalesces concurrent probes into one spawn", async () => {
    const { root } = await fixture();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const fake = fakeSubprocess({ stdout: JSON.stringify(LISTING), gate });
    const probe = createAppleSpeechRuntimeProbe({ subprocess: fake.service, packageRoot: root });
    const first = probe.probe();
    const second = probe.probe();
    release();
    const [a, b] = await Promise.all([first, second]);
    expect(a).toBe(b);
    expect(fake.specs).toHaveLength(1);
  });

  it("rejects an invalid cache TTL", () => {
    const subprocess = fakeSubprocess().service;
    expect(() => createAppleSpeechRuntimeProbe({ subprocess, packageRoot: "/tmp/x", cacheTtlMs: -1 }))
      .toThrow(RangeError);
    expect(() => createAppleSpeechRuntimeProbe({ subprocess, packageRoot: "/tmp/x", cacheTtlMs: Number.NaN }))
      .toThrow(RangeError);
  });
});

describe("runAppleLocaleCli", () => {
  it("passes install arguments as argv without a shell and returns a nonzero outcome", async () => {
    const { root } = await fixture();
    const fake = fakeSubprocess({ stdout: "", stderr: "locale not downloadable", exitCode: 1 });
    const result = await runAppleLocaleCli(["install", "zh_CN", "--json"], {
      subprocess: fake.service, packageRoot: root,
    });
    expect(fake.specs[0]!.argv).toEqual([join(root, CLI_PATH), "install", "zh_CN", "--json"]);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toBe("locale not downloadable");
    expect(result.localeCliPath).toBe(join(root, CLI_PATH));
    expect(result.descriptor.minimumMacOS).toBe("26.0");
    expect(fake.terminated()).toBe(0);
  });

  it("rejects a pre-aborted request without spawning", async () => {
    const { root } = await fixture();
    const fake = fakeSubprocess();
    const controller = new AbortController();
    controller.abort();
    await expect(runAppleLocaleCli(["locales", "--json"], {
      subprocess: fake.service, packageRoot: root, signal: controller.signal,
    })).rejects.toMatchObject({ code: "LOCALE_CLI_ABORTED" });
    expect(fake.specs).toHaveLength(0);
  });

  it("terminates a timed-out CLI child", async () => {
    const { root } = await fixture();
    const fake = fakeSubprocess({ timeout: true });
    await expect(runAppleLocaleCli(["install", "zh_CN", "--json"], {
      subprocess: fake.service, packageRoot: root, timeoutMs: 5,
    })).rejects.toMatchObject({ code: "LOCALE_CLI_TIMEOUT" });
    expect(fake.terminated()).toBe(1);
  });
});

describe("Apple Speech parsing helpers", () => {
  it("reads a descriptor from disk and reports missing/invalid as typed errors", async () => {
    const { root, descriptorPath, descriptor } = await fixture();
    expect(await readAppleSpeechDescriptor(descriptorPath)).toEqual(descriptor);
    await expect(readAppleSpeechDescriptor(join(root, "nope.json"))).rejects.toBeInstanceOf(AppleSpeechRuntimeError);
    await expect(readAppleSpeechDescriptor(join(root, "nope.json"))).rejects.toMatchObject({ code: "DESCRIPTOR_MISSING" });
  });

  it("parses a locale inventory and rejects duplicates or underflow", () => {
    expect(parseAppleLocaleInventory(LISTING)).toEqual(LISTING);
    expect(parseAppleLocaleInventory({ ...LISTING, installed: [] })).toMatchObject({ installed: [] });
    expect(() => parseAppleLocaleInventory({ ...LISTING, supported: ["en_US", "en_US"] })).toThrow(AppleSpeechRuntimeError);
    expect(() => parseAppleLocaleInventory({ ...LISTING, installed: ["en_US", "en_US"] })).toThrow(AppleSpeechRuntimeError);
    expect(() => parseAppleLocaleInventory({ ...LISTING, installed: ["zh_CN", "ja_JP"] })).toThrow(AppleSpeechRuntimeError);
    expect(() => parseAppleLocaleInventory({ ...LISTING, supported: ["not a locale"] })).toThrow(AppleSpeechRuntimeError);
    expect(() => parseAppleLocaleInventory(null)).toThrow(AppleSpeechRuntimeError);
  });
});
