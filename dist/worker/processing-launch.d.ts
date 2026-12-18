import type { ProcessingIdentity } from "../assets/processing-identity.js";
export interface ProcessingLaunch {
    readonly identity: ProcessingIdentity;
    readonly punctuationRoot: string | null;
    /** Apple Speech only: the verified locale the Worker opens its recognizer with. */
    readonly appleSpeechLocale?: string;
}
export declare function parseProcessingLaunch(input: string): ProcessingLaunch;
