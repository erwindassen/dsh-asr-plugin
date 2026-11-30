/**
 * The single audio-length constant for the whole plugin.
 *
 * A meeting has no artificial ceiling: recordings, imports and transcripts may
 * run as long as the session lasts. What stays bounded is one *chunked read*:
 * a single WAV window, one transcript candidate, one Worker run message and one
 * persisted `duration_ms` value. Those bounds exist so one read, one message or
 * one row stays small and finite; they are not a limit on meeting length.
 */
export const MAX_AUDIO_DURATION_MS = 24 * 60 * 60_000;
//# sourceMappingURL=audio-limits.js.map