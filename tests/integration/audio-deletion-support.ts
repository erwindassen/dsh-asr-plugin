/**
 * Direct column write for tests that need a stored meeting to look as if its
 * managed audio was already deleted, without going through the managed store.
 * Mirrors exactly what `SqliteMeetingRepository.recordAudioDeletion` stores.
 */
export function recordAudioDeletion(database: import("node:sqlite").DatabaseSync, meetingId: string, nowMs: number): void {
  database.prepare(`
    UPDATE meetings SET audio_deleted_at_ms = ?, updated_at_ms = max(updated_at_ms, ?)
    WHERE meeting_id = ?
  `).run(nowMs, nowMs, meetingId);
}
