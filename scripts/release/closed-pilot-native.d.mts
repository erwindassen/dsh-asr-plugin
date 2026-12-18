export type ClosedPilotNativeReleaseCode =
  | "RELEASE_BINARY_MISMATCH"
  | "RELEASE_BUILD_FAILED"
  | "RELEASE_INPUT_INVALID"
  | "RELEASE_OUTPUT_NOT_CLEAN"
  | "RELEASE_PACK_INVALID"
  | "RELEASE_POLICY_MISMATCH"
  | "RELEASE_TOOLCHAIN_UNQUALIFIED";

export class ClosedPilotNativeReleaseError extends Error {
  readonly assetId?: string;
  readonly code: ClosedPilotNativeReleaseCode;
}

export type ClosedPilotReleaseScope = "all" | "legacy";

export interface MaterializeClosedPilotNativesOptions {
  readonly repositoryRoot: string;
  /** `all` (default) builds and verifies Apple Speech; `legacy` is explicit legacy-only. */
  readonly scope?: ClosedPilotReleaseScope;
}

export interface NativeInventoryEntry {
  readonly byteLength: number;
  readonly path: string;
  readonly sha256: string;
}

export interface ClosedPilotNativeReleaseReport {
  readonly assets: readonly NativeInventoryEntry[];
}

export function materializeClosedPilotNatives(
  options: MaterializeClosedPilotNativesOptions,
): Promise<ClosedPilotNativeReleaseReport>;

export interface VerifyClosedPilotPackInventoryOptions {
  readonly packedPaths: readonly string[];
  readonly repositoryRoot: string;
  /** `all` (default) requires Apple Speech artifacts and descriptor; `legacy` is explicit legacy-only. */
  readonly scope?: ClosedPilotReleaseScope;
  /** Pinned Apple descriptor; read from repositoryRoot/src/assets when omitted. */
  readonly appleSpeechInventory?: import("./apple-speech-inventory.mjs").AppleSpeechInventory;
}

export function verifyClosedPilotPackInventory(
  options: VerifyClosedPilotPackInventoryOptions,
): Promise<ClosedPilotNativeReleaseReport>;

export function verifyPackedAppleSpeechInventory(options: {
  readonly repositoryRoot: string;
  readonly packedPaths: readonly string[];
  readonly inventory: import("./apple-speech-inventory.mjs").AppleSpeechInventory;
}): Promise<ClosedPilotNativeReleaseReport>;

export function verifyPackedFbankDisclosure(
  options: { readonly packageRoot: string },
): Promise<{ readonly assetId: "fbank-native"; readonly disclosureFiles: number }>;

export interface VerifyPackedExecutableModesOptions {
  readonly executablePaths: readonly string[];
  readonly packageRoot: string;
}

export const CLOSED_HELPER_EXECUTABLE_PATHS: readonly string[];
export const CLOSED_PILOT_EXECUTABLE_PATHS: readonly string[];

export function verifyPackedExecutableModes(
  options: VerifyPackedExecutableModesOptions,
): Promise<{ readonly executablePaths: readonly string[] }>;
