import { expect, it, vi } from "vitest";

import type { MeetingApplication } from "../../src/application/meeting-application.js";
import { AppleSpeechLocaleError } from "../../src/apple-speech/locale-service.js";
import type { AppleSpeechLocaleStatus } from "../../src/apple-speech/locale-contract.js";
import {
  registerRecordingHostRpc,
  type RecordingRpcConnection,
} from "../../src/recording/host-rpc.js";
import { RECORDING_RPC_CHANNEL } from "../../src/recording/rpc-contract.js";

type Handler = Parameters<RecordingRpcConnection["rpc"]["handle"]>[1];
type AppleLocales = {
  status: ReturnType<typeof vi.fn>;
  install: ReturnType<typeof vi.fn>;
};

const status: AppleSpeechLocaleStatus = {
  available: true,
  reason: null,
  osVersion: "26.0",
  osBuild: "25A123",
  locales: [
    { identifier: "en_US", installed: true, qualified: true },
    { identifier: "zh_CN", installed: false, qualified: true },
  ],
  install: { locale: "zh_CN", fractionCompleted: 0.42 },
};

function setup(appleLocales: AppleLocales | null = {
  status: vi.fn(async () => status),
  install: vi.fn(async (locale: string) => ({ locale, installed: true })),
}) {
  let handler: Handler | undefined;
  const connection: RecordingRpcConnection = {
    rpc: {
      handle: vi.fn((_channel, value) => {
        handler = value;
        return vi.fn(async () => undefined);
      }),
    },
  };
  const wired = appleLocales ?? undefined;
  const remove = registerRecordingHostRpc(
    connection, {} as unknown as MeetingApplication,
    undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
    undefined, wired as never,
  );
  expect(connection.rpc.handle).toHaveBeenCalledWith(RECORDING_RPC_CHANNEL, expect.any(Function), {
    authority: "loopback",
  });
  if (handler === undefined) throw new Error("handler missing");
  return { handler, remove, appleLocales: wired };
}

it("serves locale status over the loopback recording channel", async () => {
  const { handler, appleLocales } = setup();
  const signal = new AbortController().signal;
  await expect(handler("apple-speech/locales", {}, signal)).resolves.toEqual({ ok: true, value: status });
  expect(appleLocales?.status).toHaveBeenCalledWith(signal);
  await expect(handler("apple-speech/locales", { unexpected: true }, signal)).resolves.toMatchObject({
    ok: false, error: { code: "internal" },
  });
});

it("validates the install payload and forwards the locale and signal", async () => {
  const { handler, appleLocales } = setup();
  const signal = new AbortController().signal;
  await expect(handler("apple-speech/install", { locale: "zh_CN" }, signal)).resolves.toEqual({
    ok: true, value: { locale: "zh_CN", installed: true },
  });
  expect(appleLocales?.install).toHaveBeenCalledWith("zh_CN", { signal });

  for (const payload of [null, {}, { locale: "" }, { locale: 3 }, { locale: "zh_CN", extra: 1 }]) {
    await expect(handler("apple-speech/install", payload, signal)).resolves.toMatchObject({
      ok: false, error: { code: "internal" },
    });
  }
  expect(appleLocales?.install).toHaveBeenCalledTimes(1);
});

it("reports stable install failure codes as the RPC error message", async () => {
  const failing = {
    status: vi.fn(async () => status),
    install: vi.fn(async () => { throw new AppleSpeechLocaleError("INSTALL_IN_PROGRESS"); }),
  };
  const { handler } = setup(failing);
  await expect(handler("apple-speech/install", { locale: "zh_CN" }, new AbortController().signal))
    .resolves.toMatchObject({ ok: false, error: { code: "internal", message: "INSTALL_IN_PROGRESS" } });
});

it("treats the Apple locale endpoints as unknown when no service is wired", async () => {
  const { handler } = setup(null);
  const signal = new AbortController().signal;
  await expect(handler("apple-speech/locales", {}, signal)).resolves.toMatchObject({ ok: false, error: { code: "internal" } });
  await expect(handler("apple-speech/install", { locale: "zh_CN" }, signal)).resolves.toMatchObject({
    ok: false, error: { code: "internal" },
  });
});
