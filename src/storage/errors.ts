export type MeetingRepositoryErrorCode =
  | "INVALID_INPUT"
  | "MEETING_NOT_FOUND"
  | "ENGINE_BUSY"
  | "INVALID_MEETING_STATE"
  | "TRANSCRIPT_VERSION_CONFLICT"
  | "RUN_STATE_CONFLICT"
  | "DELETE_INCOMPLETE"
  | "DATA_ROOT_IN_USE"
  | "SCHEMA_VERSION_UNSUPPORTED"
  | "DATABASE_INTEGRITY_FAILED"
  | "STORAGE_FAILURE"
  /** The managed audio of this meeting was deleted on purpose. */
  | "AUDIO_DELETED"
  /** A permanent action arrived without its explicit confirmation flag. */
  | "CONFIRMATION_REQUIRED"
  /** The meeting exists, but its managed audio is already gone. */
  | "AUDIO_NOT_FOUND";

export class MeetingRepositoryError extends Error {
  constructor(
    readonly code: MeetingRepositoryErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "MeetingRepositoryError";
  }
}
