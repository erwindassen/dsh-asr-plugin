import type { RuntimeAssetsInput } from "./runtime-assets.js";
import type { ModelSettingsStatus } from "./model-settings-contract.js";
import type { AppleSpeechProbeSource, AppleSpeechSubprocess } from "../apple-speech/runtime-descriptor.js";
export interface ModelSettingsInput extends RuntimeAssetsInput {
    /** Long-lived cached probe wired by the host; a one-shot probe is built from `subprocess` otherwise. */
    readonly appleSpeechProbe?: AppleSpeechProbeSource;
    /** Selected Apple Speech locale (`apple_speech_locale`). */
    readonly appleSpeechLocale?: string;
    /** DSH subprocess service used to run the pinned locale inventory CLI. */
    readonly subprocess?: AppleSpeechSubprocess;
}
export declare function readModelSettings(input: ModelSettingsInput, _legacyPreference?: boolean): Promise<ModelSettingsStatus>;
