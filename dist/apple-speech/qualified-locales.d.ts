/**
 * Locales whose Apple Speech recognition path this plugin qualifies. Adding a
 * locale changes the set of supported, tested recognition paths and requires
 * the documented qualification evidence before it is listed here.
 */
export declare const APPLE_SPEECH_QUALIFIED_LOCALES: readonly ["en_US", "zh_CN"];
export type AppleSpeechQualifiedLocale = (typeof APPLE_SPEECH_QUALIFIED_LOCALES)[number];
export declare function isQualifiedAppleSpeechLocale(value: unknown): value is AppleSpeechQualifiedLocale;
