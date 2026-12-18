import type { ClientConnectionRpc } from "@deepseek-ai/dsh-client-connection/client";
import type { ModelSettingsStatus } from "../assets/model-settings-contract.js";
import type { AppleSpeechInstallResult, AppleSpeechLocaleStatus } from "../apple-speech/locale-contract.js";
export declare function readModelStatus(rpc: ClientConnectionRpc, signal?: AbortSignal): Promise<ModelSettingsStatus>;
export declare function parseAppleSpeechLocaleStatus(value: unknown): AppleSpeechLocaleStatus;
export declare function readAppleLocaleStatus(rpc: ClientConnectionRpc, signal?: AbortSignal): Promise<AppleSpeechLocaleStatus>;
/**
 * Requests an on-demand locale installation. The RPC resolves once the
 * installer reports completion; progress is observed through locale status.
 * A failed install rejects with an `AppleSpeechInstallErrorCode` message.
 */
export declare function installAppleSpeechLocale(rpc: ClientConnectionRpc, locale: string, signal?: AbortSignal): Promise<AppleSpeechInstallResult>;
