import { expect, it, vi } from "vitest";

import {
  installAppleSpeechLocale,
  parseAppleSpeechLocaleStatus,
  readAppleLocaleStatus,
} from "../../src/client/model-settings-client.js";

const status = {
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

it("normalizes a locale status response with a missing install field to idle", () => {
  const { install: _install, ...withoutInstall } = status;
  expect(parseAppleSpeechLocaleStatus(withoutInstall)).toEqual({ ...status, install: null });
});

it("rejects malformed locale status payloads", () => {
  const bad = [
    null,
    {},
    { ...status, available: "yes" },
    { ...status, reason: 5 },
    { ...status, osVersion: 5 },
    { ...status, osBuild: 5 },
    { ...status, locales: "en_US" },
    { ...status, locales: [{ identifier: "en_US", installed: "yes", qualified: true }] },
    { ...status, locales: [{ identifier: "en_US", installed: true, qualified: 1 }] },
    { ...status, install: "installing" },
    { ...status, install: { locale: "zh_CN", fractionCompleted: 2 } },
    { ...status, install: { locale: "", fractionCompleted: 0.2 } },
  ];
  for (const payload of bad) expect(() => parseAppleSpeechLocaleStatus(payload)).toThrow("INVALID_RESPONSE");
});

it("reads locale status through the loopback RPC with the abort signal", async () => {
  const signal = new AbortController().signal;
  const rpc = { call: vi.fn(async () => ({ ok: true, value: status })) };
  await expect(readAppleLocaleStatus(rpc as never, signal)).resolves.toEqual(status);
  expect(rpc.call).toHaveBeenCalledWith("/api", "dsh-asr-recording/apple-speech/locales", {}, signal);
});

it("surfaces the server error code when reading locale status fails", async () => {
  const rpc = { call: vi.fn(async () => ({ ok: false, error: { code: "internal", message: "RUNTIME_UNAVAILABLE" } })) };
  await expect(readAppleLocaleStatus(rpc as never)).rejects.toThrow("RUNTIME_UNAVAILABLE");
});

it("requests a locale install and validates the completion response", async () => {
  const signal = new AbortController().signal;
  const rpc = { call: vi.fn(async () => ({ ok: true, value: { locale: "zh_CN", installed: true } })) };
  await expect(installAppleSpeechLocale(rpc as never, "zh_CN", signal)).resolves.toEqual({ locale: "zh_CN", installed: true });
  expect(rpc.call).toHaveBeenCalledWith("/api", "dsh-asr-recording/apple-speech/install", { locale: "zh_CN" }, signal);
});

it("rejects a mismatched completion and propagates install error codes", async () => {
  const mismatch = { call: vi.fn(async () => ({ ok: true, value: { locale: "en_US", installed: true } })) };
  await expect(installAppleSpeechLocale(mismatch as never, "zh_CN")).rejects.toThrow("INVALID_RESPONSE");
  const partial = { call: vi.fn(async () => ({ ok: true, value: { locale: "zh_CN", installed: false } })) };
  await expect(installAppleSpeechLocale(partial as never, "zh_CN")).rejects.toThrow("INVALID_RESPONSE");
  const failed = { call: vi.fn(async () => ({ ok: false, error: { code: "internal", message: "INSTALL_IN_PROGRESS" } })) };
  await expect(installAppleSpeechLocale(failed as never, "zh_CN")).rejects.toThrow("INSTALL_IN_PROGRESS");
});
