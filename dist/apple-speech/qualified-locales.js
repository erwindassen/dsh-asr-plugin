/**
 * Locales whose Apple Speech recognition path this plugin qualifies. Adding a
 * locale changes the set of supported, tested recognition paths and requires
 * the documented qualification evidence before it is listed here.
 */
export const APPLE_SPEECH_QUALIFIED_LOCALES = Object.freeze(["en_US", "zh_CN"]);
export function isQualifiedAppleSpeechLocale(value) {
    return typeof value === "string" && APPLE_SPEECH_QUALIFIED_LOCALES.includes(value);
}
//# sourceMappingURL=qualified-locales.js.map