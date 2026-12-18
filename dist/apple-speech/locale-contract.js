/**
 * Client-safe contract for Apple Speech locale discovery and on-demand
 * language installation. The Host owns process access; the settings client
 * only reads this shape over the loopback recording RPC.
 */
/** The two locales the Host accepts for discovery and installation. */
export const APPLE_SPEECH_QUALIFIED_LOCALES = ["en_US", "zh_CN"];
/** Install failures the settings client can name in a user-facing message. */
export const APPLE_SPEECH_INSTALL_ERROR_CODES = [
    "LOCALE_NOT_ALLOWED",
    "LOCALE_UNAVAILABLE",
    "UNSUPPORTED_OS",
    "RUNTIME_UNAVAILABLE",
    "INSTALL_IN_PROGRESS",
    "INSTALL_REQUEST_FAILED",
    "INSTALL_FAILED",
    "INSTALL_NOT_COMPLETED",
    "INSTALL_ABORTED",
    "INSTALL_TIMEOUT",
];
/** Error codes the locale CLI itself reports as a final JSON event. */
export const APPLE_SPEECH_CLI_ERROR_CODES = [
    "LOCALE_NOT_ALLOWED",
    "LOCALE_UNAVAILABLE",
    "INSTALL_REQUEST_FAILED",
    "INSTALL_FAILED",
    "INSTALL_NOT_COMPLETED",
    "UNSUPPORTED_OS",
];
export function isQualifiedAppleSpeechLocale(value) {
    return APPLE_SPEECH_QUALIFIED_LOCALES.includes(value);
}
//# sourceMappingURL=locale-contract.js.map