import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  SubprocessCollectedOutputs,
  SubprocessHandle,
  SubprocessSpawnSpec,
} from "@deepseek-ai/dsh-subprocess";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppleSpeechLocaleError, AppleSpeechLocaleService } from "../../src/apple-speech/locale-service.js";
import type { AppleSpeechInstallProgress } from "../../src/apple-speech/locale-contract.js";
import type { AppleSpeechRuntimeProbe, AppleSpeechProbeResult, AppleSpeechSubprocess } from "../../src/apple-speech/runtime-descriptor.js";

const CLI_BYTES = Buffer.from("#!/bin/sh\n# fake locale cli");
const ADDON_BYTES = Buffer.from("fake addon");
const sha256 = (value: Buffer) => createHash("sha256").update(value).digest("hex");

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(directories.splice(0).map(directory => rm(directory, { recursive: true, force: true })));
});

type FakeHandle = {
  push(text: string): void;
  finish(exitCode: number, signal?: NodeJS.Signals | null): void;
  terminated: () => number;
  handle: SubprocessHandle;
};

type FakeSubprocess = {
  service: { spawn: ReturnType<typeof vi.fn> };
  specs: SubprocessSpawnSpec[];
  handles: FakeHandle[];
  onSpawn?: (handle: FakeHandle) => void;
};

function fakeSubprocess(): FakeSubprocess {
  const specs: SubprocessSpawnSpec[] = [];
  const handles: FakeHandle[] = [];
  const state: FakeSubprocess = { specs, handles, service: { spawn: vi.fn() } };
  state.service.spawn.mockImplementation((spec: SubprocessSpawnSpec) => {
    specs.push(spec);
    let buffer = "";
    let terminated = 0;
    let exitCode: number | null = null;
    let exitSignal: NodeJS.Signals | null = null;
    let settled = false;
    let resolveDone!: (outcome: { exitCode: number | null; signal: NodeJS.Signals | null }) => void;
    const done = new Promise<{ exitCode: number | null; signal: NodeJS.Signals | null }>(resolve => {
      resolveDone = resolve;
    });
    const finish = (code: number, signal: NodeJS.Signals | null = null): void => {
      exitCode = code;
      exitSignal = signal;
      if (settled) return;
      settled = true;
      resolveDone({ exitCode, signal: exitSignal });
    };
    const handle: FakeHandle = {
      push(text) { buffer += text; },
      finish,
      terminated: () => terminated,
      handle: {
        collected: {
          stdout: {
            readFrom(from: number) {
              return { text: buffer.slice(from), nextOffset: buffer.length, lossy: false };
            },
          },
          stderr: { readFrom: () => ({ text: "", nextOffset: 0, lossy: false }) },
        } as unknown as SubprocessCollectedOutputs,
        done,
        terminate() { terminated += 1; finish(exitCode ?? 0, "SIGTERM"); },
        async waitForExit(signal?: AbortSignal) {
          if (signal?.aborted === true) return false;
          if (settled) return true;
          return new Promise<boolean>(resolve => {
            const onAbort = (): void => { cleanup(); resolve(false); };
            const cleanup = (): void => { signal?.removeEventListener("abort", onAbort); };
            signal?.addEventListener("abort", onAbort, { once: true });
            void done.then(() => { cleanup(); resolve(true); });
          });
        },
      } as unknown as SubprocessHandle,
    };
    handles.push(handle);
    state.onSpawn?.(handle);
    return handle.handle;
  });
  return state;
}

async function packageRoot(withDescriptor = true): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "dsh-apple-locale-service-"));
  directories.push(root);
  await mkdir(join(root, "dist/assets"), { recursive: true });
  await mkdir(join(root, "dist/native/darwin-arm64"), { recursive: true });
  await writeFile(join(root, "dist/native/darwin-arm64/dsh-asr-apple-locale"), CLI_BYTES);
  await writeFile(join(root, "dist/native/darwin-arm64/apple-speech.node"), ADDON_BYTES);
  if (withDescriptor) {
    await writeFile(join(root, "dist/assets/apple-speech.json"), JSON.stringify({
      schemaVersion: 1,
      apiVersion: 1,
      minimumMacOS: "26.0",
      addon: {
        path: "dist/native/darwin-arm64/apple-speech.node",
        sha256: sha256(ADDON_BYTES), bytes: ADDON_BYTES.length,
      },
      localeCli: {
        path: "dist/native/darwin-arm64/dsh-asr-apple-locale",
        sha256: sha256(CLI_BYTES), bytes: CLI_BYTES.length,
      },
    }));
  }
  return root;
}

function probeResult(overrides: Partial<AppleSpeechProbeResult> = {}): AppleSpeechProbeResult {
  return {
    available: true,
    osVersion: "26.0",
    osBuild: "25A123",
    supported: ["en_US", "zh_CN", "fr_FR"],
    installed: ["en_US"],
    addonSha256: "a".repeat(64),
    ...overrides,
  };
}

function fakeProbe(getResult: () => AppleSpeechProbeResult) {
  const probe = {
    probe: vi.fn(async (_request?: { refresh?: boolean; signal?: AbortSignal }) => getResult()),
    invalidate: vi.fn(),
  } as unknown as AppleSpeechRuntimeProbe & {
    probe: ReturnType<typeof vi.fn>;
    invalidate: ReturnType<typeof vi.fn>;
  };
  return probe;
}

function progressLine(locale: string, fractionCompleted: number): string {
  return `${JSON.stringify({ event: "progress", locale, fractionCompleted })}\n`;
}

function completeLine(locale: string, fractionCompleted = 1, installed = true): string {
  return `${JSON.stringify({ event: "complete", locale, fractionCompleted, installed })}\n`;
}

async function serviceWith(
  options: { root?: string; result?: () => AppleSpeechProbeResult; timeoutMs?: number } = {},
) {
  const root = options.root ?? await packageRoot();
  const subprocess = fakeSubprocess();
  const probe = fakeProbe(options.result ?? (() => probeResult()));
  const service = new AppleSpeechLocaleService({
    subprocess: subprocess.service as unknown as AppleSpeechSubprocess,
    packageRoot: root,
    probe,
    progressPollMs: 1,
    ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
  });
  return { service, subprocess, probe, root };
}

async function expectCode(promise: Promise<unknown>, code: string): Promise<void> {
  await expect(promise).rejects.toBeInstanceOf(AppleSpeechLocaleError);
  await expect(promise).rejects.toMatchObject({ code });
}

describe("AppleSpeechLocaleService.status", () => {
  it("reports only qualified, OS-supported locales and their installed state", async () => {
    const { service, subprocess, probe } = await serviceWith();
    const status = await service.status();
    expect(status).toEqual({
      available: true,
      reason: null,
      osVersion: "26.0",
      osBuild: "25A123",
      locales: [
        { identifier: "en_US", installed: true, qualified: true },
        { identifier: "zh_CN", installed: false, qualified: true },
      ],
      install: null,
    });
    expect(probe.probe).toHaveBeenCalledWith({});
    expect(subprocess.service.spawn).not.toHaveBeenCalled();
  });

  it("reports the probe reason and no locales when the runtime is unavailable", async () => {
    const { service } = await serviceWith({
      result: () => probeResult({ available: false, reason: "DESCRIPTOR_MISSING", supported: [], installed: [] }),
    });
    await expect(service.status()).resolves.toEqual({
      available: false,
      reason: "DESCRIPTOR_MISSING",
      osVersion: "26.0",
      osBuild: "25A123",
      locales: [],
      install: null,
    });
  });
});

describe("AppleSpeechLocaleService.install", () => {
  it("rejects locales outside the allowlist before probing or spawning", async () => {
    const { service, subprocess, probe } = await serviceWith();
    await expectCode(service.install("fr_FR"), "LOCALE_NOT_ALLOWED");
    expect(probe.probe).not.toHaveBeenCalled();
    expect(subprocess.service.spawn).not.toHaveBeenCalled();
  });

  it("rejects an allowlisted locale that the OS does not list as supported", async () => {
    const { service, subprocess } = await serviceWith({
      result: () => probeResult({ supported: ["en_US"], installed: ["en_US"] }),
    });
    await expectCode(service.install("zh_CN"), "LOCALE_UNAVAILABLE");
    expect(subprocess.service.spawn).not.toHaveBeenCalled();
  });

  it("maps runtime and OS probe failures to stable codes", async () => {
    const missing = await serviceWith({ root: await packageRoot(false) });
    await expect(missing.service.install("zh_CN")).rejects.toMatchObject({ code: "RUNTIME_UNAVAILABLE" });
    expect(missing.subprocess.service.spawn).not.toHaveBeenCalled();

    const unsupported = await serviceWith({
      result: () => probeResult({ available: false, reason: "OS_UNSUPPORTED", supported: [], installed: [] }),
    });
    await expect(unsupported.service.install("zh_CN")).rejects.toMatchObject({ code: "UNSUPPORTED_OS" });
  });

  it("returns success without spawning when the locale is already installed", async () => {
    const { service, subprocess } = await serviceWith();
    await expect(service.install("en_US")).resolves.toEqual({ locale: "en_US", installed: true });
    expect(subprocess.service.spawn).not.toHaveBeenCalled();
  });

  it("streams monotonic progress, exposes it through status and guards one installer", async () => {
    let installed = false;
    const { service, subprocess, probe, root } = await serviceWith({
      result: () => probeResult({ installed: installed ? ["en_US", "zh_CN"] : ["en_US"] }),
    });
    let gate!: () => void;
    const wait = new Promise<void>(resolve => { gate = resolve; });
    subprocess.onSpawn = handle => {
      handle.push(progressLine("zh_CN", 0.42));
      void wait.then(() => {
        installed = true;
        handle.push(progressLine("zh_CN", 0.5));
        handle.push(completeLine("zh_CN"));
        handle.finish(0);
      });
    };
    const events: AppleSpeechInstallProgress[] = [];
    const installing = service.install("zh_CN", { onProgress: progress => events.push(progress) });

    await vi.waitFor(() => expect(subprocess.service.spawn).toHaveBeenCalled());
    expect(subprocess.specs[0]?.argv).toEqual([
      join(root, "dist/native/darwin-arm64/dsh-asr-apple-locale"), "install", "zh_CN", "--json",
    ]);
    await vi.waitFor(async () => {
      const status = await service.status();
      expect(status.install).toEqual({ locale: "zh_CN", fractionCompleted: 0.42 });
    });
    expect(events[0]).toEqual({ locale: "zh_CN", fractionCompleted: 0 });
    expect(events.every(progress => progress.locale === "zh_CN")).toBe(true);
    await expectCode(service.install("en_US"), "INSTALL_IN_PROGRESS");
    expect(probe.probe).toHaveBeenCalledWith({ refresh: true });

    gate();
    await expect(installing).resolves.toEqual({ locale: "zh_CN", installed: true });
    expect(events).toEqual([
      { locale: "zh_CN", fractionCompleted: 0 },
      { locale: "zh_CN", fractionCompleted: 0.42 },
      { locale: "zh_CN", fractionCompleted: 0.5 },
      { locale: "zh_CN", fractionCompleted: 1 },
    ]);
    expect(subprocess.handles[0]?.terminated()).toBe(0);
    expect(probe.invalidate).toHaveBeenCalled();
    await expect(service.status()).resolves.toMatchObject({
      install: null,
      locales: [
        { identifier: "en_US", installed: true, qualified: true },
        { identifier: "zh_CN", installed: true, qualified: true },
      ],
    });
  });

  it("delivers progress and completion emitted together when the CLI exits", async () => {
    const { service, subprocess } = await serviceWith();
    subprocess.onSpawn = handle => {
      handle.push(progressLine("zh_CN", 0.25) + progressLine("zh_CN", 0.75) + completeLine("zh_CN"));
      handle.finish(0);
    };
    const events: number[] = [];
    await expect(service.install("zh_CN", {
      onProgress: progress => events.push(progress.fractionCompleted),
    })).resolves.toEqual({ locale: "zh_CN", installed: true });
    expect(events).toEqual([0, 0.25, 0.75, 1]);
  });

  it("surfaces a CLI error event with its code and message", async () => {
    const { service, subprocess } = await serviceWith();
    subprocess.onSpawn = handle => {
      handle.push(`${JSON.stringify({ event: "error", locale: "zh_CN", code: "INSTALL_FAILED", message: "boom" })}\n`);
      handle.finish(1);
    };
    await expect(service.install("zh_CN")).rejects.toMatchObject({ code: "INSTALL_FAILED", message: "boom" });
    await expect(service.status()).resolves.toMatchObject({ install: null });
  });

  it.each([
    ["exit zero without complete", "", 0, "INSTALL_NOT_COMPLETED"],
    ["exit two without error event", "", 2, "INSTALL_REQUEST_FAILED"],
    ["exit one without error event", "", 1, "INSTALL_FAILED"],
    ["malformed JSON output", "not json\n", 0, "INSTALL_FAILED"],
    ["mismatched locale output", progressLine("en_US", 0.5) + completeLine("en_US"), 0, "INSTALL_FAILED"],
    ["complete claiming a fraction below one", completeLine("zh_CN", 0.9) + "", 0, "INSTALL_FAILED"],
    ["unknown error code", `${JSON.stringify({ event: "error", locale: "zh_CN", code: "SOMETHING", message: "x" })}\n`, 1, "INSTALL_FAILED"],
  ])("rejects %s", async (_label, stdout, exitCode, expectedCode) => {
    const { service, subprocess } = await serviceWith();
    subprocess.onSpawn = handle => {
      if (stdout !== "") handle.push(stdout);
      handle.finish(exitCode);
    };
    await expectCode(service.install("zh_CN"), expectedCode);
  });

  it("terminates a stalled installer and maps the timeout to INSTALL_TIMEOUT", async () => {
    const { service, subprocess } = await serviceWith({ timeoutMs: 20 });
    subprocess.onSpawn = handle => { handle.push(progressLine("zh_CN", 0.1)); };
    await expectCode(service.install("zh_CN"), "INSTALL_TIMEOUT");
    expect(subprocess.handles[0]?.terminated()).toBe(1);
    await expect(service.status()).resolves.toMatchObject({ install: null });
  }, 5_000);

  it("rejects an already aborted request without spawning", async () => {
    const { service, subprocess } = await serviceWith();
    await expectCode(service.install("zh_CN", { signal: AbortSignal.abort() }), "INSTALL_ABORTED");
    expect(subprocess.service.spawn).not.toHaveBeenCalled();
  });

  it("releases the installer guard after a failed run", async () => {
    const { service, subprocess } = await serviceWith();
    subprocess.onSpawn = handle => {
      handle.push(`${JSON.stringify({ event: "error", locale: "zh_CN", code: "INSTALL_FAILED", message: "first" })}\n`);
      handle.finish(1);
    };
    await expectCode(service.install("zh_CN"), "INSTALL_FAILED");
    await expect(service.status()).resolves.toMatchObject({ install: null });
  });
});
