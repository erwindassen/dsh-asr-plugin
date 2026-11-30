import type { ConfigPageForm } from "@deepseek-ai/dsh-client-ui-plugin-manager/client";
import type { ClientConnectionRpc } from "@deepseek-ai/dsh-client-connection/client";
/** One field write on the settings Remote; the shape the shared form sends. */
type SettingsOp = {
    readonly op: "set";
    readonly path: readonly string[];
    readonly value: unknown;
};
import { type UiAppearance } from "./appearance.js";
import type { ModelSettingsTranslate } from "./model-settings-locales.js";
interface Props {
    readonly form: ConfigPageForm | undefined;
    readonly rpc: ClientConnectionRpc;
    readonly t: ModelSettingsTranslate;
    /** Host-supplied binding; omitted, the section reads the plugin Config keys. */
    readonly okf?: OkfSettingsBinding;
    /**
     * The settings Remote, for a refusal the shared form swallows. Its `mutate`
     * returns `false` and discards the Host's reason, so a write that is refused
     * looks identical to a write that did nothing.
     */
    readonly remote?: SettingsMutator | undefined;
}
/** The one call this page makes on the settings Remote, and what a refusal says. */
export interface SettingsMutator {
    mutate(namespace: string, ops: readonly SettingsOp[], revision: number): Promise<{
        readonly ok: true;
    } | {
        readonly ok: false;
        readonly error: {
            readonly message: string;
        };
    }>;
}
export interface OkfSettingsValues {
    readonly directory: string;
    readonly autoIngest: boolean;
}
/**
 * Persistence surface for the Open knowledge base section. A host that keeps
 * these settings outside the `dsh-asr` Config schema passes its own binding
 * instead of relying on the default `okf_directory` / `okf_ingest` keys.
 */
export interface OkfSettingsBinding {
    readonly directory: string;
    readonly autoIngest: boolean;
    readonly writable: boolean;
    chooseDirectory(): Promise<string | null>;
    save(next: OkfSettingsValues): Promise<boolean>;
}
/**
 * Persistence surface for the appearance section. A host that keeps these
 * settings elsewhere passes its own binding, like the Open knowledge base one.
 */
export interface AppearanceSettingsBinding {
    readonly value: UiAppearance;
    readonly writable: boolean;
    /** @returns whether the Host accepted the write. */
    save(next: UiAppearance): Promise<boolean>;
    /**
     * The Host's own words for the last refusal, when the Remote could report
     * one. Shown verbatim: a paraphrase of a validation error is worse than none.
     */
    refusal?(): string | null;
}
/**
 * The plugin's settings page.
 *
 * Transcripts live in the database and a one-off save asks for its own file, so
 * there is no transcript folder to configure: the Open knowledge base section is
 * the whole page.
 */
export declare function TranscriptSettings({ form, rpc, t, okf, remote }: Props): import("react/jsx-runtime").JSX.Element;
export {};
