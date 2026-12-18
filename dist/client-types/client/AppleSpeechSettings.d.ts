import type { ConfigPageForm } from "@deepseek-ai/dsh-client-ui-plugin-manager/client";
import type { ClientConnectionRpc } from "@deepseek-ai/dsh-client-connection/client";
import type { ModelSettingsStatus } from "../assets/model-settings-contract.js";
import type { ModelSettingsLocaleKey, ModelSettingsTranslate } from "./model-settings-locales.js";
type Props = {
    form: ConfigPageForm | undefined;
    rpc: ClientConnectionRpc;
    t: ModelSettingsTranslate;
    models: ModelSettingsStatus | null;
};
/** Display name for a locale identifier; unknown identifiers fall back to the raw tag. */
export declare function appleLocaleLabel(identifier: string, t: ModelSettingsTranslate): string;
/** Maps a Host install error code to the message the settings page shows. */
export declare function appleInstallErrorKey(code: string | null): ModelSettingsLocaleKey;
/**
 * The Apple section stays quiet unless it is relevant: either Apple Speech is
 * the selected engine, or this build can run it. A macOS 26+ machine sees the
 * locale pack controls before switching engines so installation can happen
 * first; a machine without the runtime sees nothing until Apple is selected,
 * where the section names the unavailable reason.
 */
export declare function AppleSpeechSettings(props: Props): import("react").JSX.Element | null;
export {};
