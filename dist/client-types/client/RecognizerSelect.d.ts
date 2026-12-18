import type { ConfigForm } from "@deepseek-ai/dsh-client-ui-settings/client";
import type { Translate } from "./RecordingPanel.js";
export type RecognizerEngine = "paraformer" | "parakeet" | "apple";
interface RecognizerSelectProps {
    readonly revision?: number | undefined;
    readonly settings: ConfigForm<Record<string, unknown>> | undefined;
    readonly translate: Translate;
}
/**
 * Recognition engine switch for the next recording. Each option names the
 * engine together with its actual coverage or selected locale, since the
 * engines are multilingual models rather than free-standing languages. The
 * choice is the profile `asr_engine` setting, so it stays in step with the
 * plugin settings page, and it is read on every render instead of subscribed so
 * this panel stays a pure view of the recording state.
 */
export declare function RecognizerSelect(props: RecognizerSelectProps): import("react").JSX.Element;
export {};
