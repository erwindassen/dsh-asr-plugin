import { expect, it, vi } from "vitest";
import { readModelStatus } from "../../src/client/model-settings-client.js";

const ready = { state: "ready", issues: [] };
const status = { engine: "paraformer", mode: "enhanced", preference: null, inheritedLegacy: false,
  selectedReady: true, base: ready, parakeet: ready, punctuation: ready, native: ready,
  dataDirectory: "/owned/data" };

it("reads automatic punctuation status without a configuration write", async () => {
  const rpc = { call: vi.fn(async () => ({ ok: true, value: status })) };
  expect(await readModelStatus(rpc as never)).toEqual(status);
  expect(rpc.call).toHaveBeenCalledWith("/api", "dsh-asr-recording/models/status", {}, undefined);
});

it("preserves grouped repair details without treating damaged punctuation as ready", async () => {
  const damaged = { ...status, selectedReady: false, punctuation: { state: "invalid",
    issues: [{ id: "punc-model", code: "ASSET_MISMATCH", action: "restage" }] } };
  const rpc = { call: vi.fn(async () => ({ ok: true, value: damaged })) };
  expect(await readModelStatus(rpc as never)).toEqual(damaged);
});

it("rejects invalid mode responses", async () => {
  const rpc = { call: vi.fn(async () => ({ ok: true, value: { ...status, mode: "unknown" } })) };
  await expect(readModelStatus(rpc as never)).rejects.toThrow("INVALID_RESPONSE");
});

it("accepts an Apple Speech status with its readiness inventory", async () => {
  const apple = { engine: "apple", mode: "enhanced", preference: null, inheritedLegacy: false,
    selectedReady: true, base: ready, parakeet: ready, punctuation: ready, native: ready,
    dataDirectory: "/owned/data", apple: { available: true, reason: null, locale: "zh_CN",
      localeAllowlisted: true, localeInstalled: true, osVersion: "26.0", osBuild: "25A123",
      supported: ["en_US", "zh_CN"], installed: ["zh_CN"] } };
  const rpc = { call: vi.fn(async () => ({ ok: true, value: apple })) };
  expect(await readModelStatus(rpc as never)).toEqual(apple);
});

it("rejects malformed Apple Speech readiness payloads", async () => {
  for (const apple of [null, "apple", { available: "yes" }, { available: true, supported: "en_US" },
    { available: true, locale: 5 }, { available: true, installed: [1] }]) {
    const rpc = { call: vi.fn(async () => ({ ok: true, value: {
      engine: "apple", mode: "enhanced", preference: null, inheritedLegacy: false,
      selectedReady: false, base: ready, parakeet: ready, punctuation: ready, native: ready,
      dataDirectory: "/owned/data", apple,
    } })) };
    await expect(readModelStatus(rpc as never)).rejects.toThrow("INVALID_RESPONSE");
  }
});
