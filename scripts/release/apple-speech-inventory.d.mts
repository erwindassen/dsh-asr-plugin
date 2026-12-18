export interface AppleSpeechArtifactPin {
  readonly path: string;
  readonly sha256: string;
  readonly bytes: number;
}

export interface AppleSpeechInventory {
  readonly schemaVersion: 1;
  readonly apiVersion: number;
  readonly minimumMacOS: string;
  readonly addon: AppleSpeechArtifactPin;
  readonly localeCli: AppleSpeechArtifactPin;
}

export interface AppleSpeechNativeAsset {
  readonly id: "apple-speech-addon";
  readonly relativePath: string;
}

export interface AppleSpeechToolchainFacts {
  readonly developerDir: string;
  readonly xcodeVersion: string;
  readonly sdkVersion: string;
  readonly appleClangVersion: string;
  readonly nodeVersion: string;
  readonly pnpmVersion: string;
}

export interface ToolchainCommandResult {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

export type ToolchainCommandRunner = (
  command: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv,
) => ToolchainCommandResult;

export interface AppleSpeechQualifiedToolchainOptions {
  readonly env?: NodeJS.ProcessEnv;
  readonly platform?: NodeJS.Platform;
  readonly architecture?: string;
  readonly nodeVersion?: string;
  readonly run?: ToolchainCommandRunner;
  readonly developerDir?: string;
}

export interface AppleSpeechSmokeResult {
  readonly addon: { readonly apiVersion: number; readonly osVersion: string; readonly osBuild: string };
  readonly locale: {
    readonly osVersion: string;
    readonly osBuild: string;
    readonly supportedCount: number;
    readonly installedCount: number;
  };
}

export interface VerifiedAppleSpeechArtifacts {
  readonly addon: { readonly path: string; readonly byteLength: number; readonly sha256: string };
  readonly localeCli: { readonly path: string; readonly byteLength: number; readonly sha256: string };
  readonly smoke: AppleSpeechSmokeResult;
}

export const APPLE_SPEECH_INVENTORY_SOURCE_PATH: "src/assets/apple-speech.json";
export const APPLE_SPEECH_DESCRIPTOR_PATH: "dist/assets/apple-speech.json";
export const APPLE_SPEECH_ADDON_PATH: "dist/native/darwin-arm64/apple-speech.node";
export const APPLE_SPEECH_LOCALE_CLI_PATH: "dist/native/darwin-arm64/dsh-asr-apple-locale";
export const APPLE_SPEECH_NATIVE_ASSET: AppleSpeechNativeAsset;
export const APPLE_SPEECH_API_VERSION: 1;
export const APPLE_SPEECH_MINIMUM_MACOS: "26.0";
export const APPLE_SPEECH_QUALIFIED_TOOLCHAIN: {
  readonly xcodeVersion: "27.3";
  readonly sdkVersion: "27.3";
  readonly appleClangVersion: "21.0.0";
  readonly nodeVersion: "24.22.3";
  readonly pnpmVersion: "10.33.2";
};

export function parseAppleSpeechInventory(value: unknown): AppleSpeechInventory;
export function readAppleSpeechInventory(repositoryRoot: string): Promise<AppleSpeechInventory>;
export function readAppleSpeechInventoryIfPresent(repositoryRoot: string): Promise<AppleSpeechInventory | null>;
export function descriptorFromAppleSpeechBuildReport(report: unknown): AppleSpeechInventory;
export function assertAppleSpeechDescriptorPinned(
  descriptor: AppleSpeechInventory,
  inventory: AppleSpeechInventory,
): void;
export function appleSpeechDeveloperDir(env?: NodeJS.ProcessEnv): string;
export function assertAppleSpeechQualifiedToolchain(
  options?: AppleSpeechQualifiedToolchainOptions,
): AppleSpeechToolchainFacts;

export function runAppleSpeechBuild(options: {
  readonly repositoryRoot: string;
  readonly outputDirectory: string;
  readonly reportPath: string;
  readonly env?: NodeJS.ProcessEnv;
}): Promise<unknown>;

export function verifyAppleSpeechArtifacts(options: {
  readonly addonPath: string;
  readonly localeCliPath: string;
  readonly inventory: AppleSpeechInventory;
  readonly env?: NodeJS.ProcessEnv;
}): Promise<VerifiedAppleSpeechArtifacts>;

export function buildAndVerifyAppleSpeech(options: {
  readonly repositoryRoot: string;
  readonly outputDirectory: string;
  readonly inventory: AppleSpeechInventory;
  readonly env?: NodeJS.ProcessEnv;
}): Promise<VerifiedAppleSpeechArtifacts & { readonly descriptor: AppleSpeechInventory }>;
