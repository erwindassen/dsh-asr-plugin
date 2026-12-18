export interface PrepareAppleReleaseArguments {
  previous: string;
  out: string;
  version: string;
}

export interface CarriedNativeAddon {
  path: string;
  byteLength: number;
  sha256: string;
}

export interface PrepareAppleReleaseResult {
  version: string;
  output: string;
  fileCount: number;
  assets: Array<{ id?: string; path: string; byteLength?: number; sha256?: string }>;
  appleSpeech: {
    addon: { path: string; byteLength: number; sha256: string };
    localeCli: { path: string; byteLength: number; sha256: string };
    smoke: Record<string, unknown>;
  };
  helper: { signingMode: "ad-hoc"; manifestSha256: string; carriedFrom: string };
  carriedNative: CarriedNativeAddon[];
  toolchain: {
    developerDir: string;
    xcodeVersion: string;
    sdkVersion: string;
    appleClangVersion: string;
    nodeVersion: string;
    pnpmVersion: string;
  };
}

export function parsePrepareArguments(argv: string[]): PrepareAppleReleaseArguments;
export function verifyCarriedNativeAddons(previousRoot: string): Promise<CarriedNativeAddon[]>;
export function verifyCarriedHelper(root: string, previousRoot: string): Promise<PrepareAppleReleaseResult["helper"]>;
export function prepareAppleRelease(options: {
  root?: string;
  previous: string;
  out: string;
  version: string;
}): Promise<PrepareAppleReleaseResult>;
