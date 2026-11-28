import { MAX_AUDIO_DURATION_MS } from "../audio/audio-limits.js";

export const SCHEMA_VERSION = 9;

/**
 * `duration_ms` is stored as a single bounded read, never as a meeting-length
 * ceiling: the bound is the shared `MAX_AUDIO_DURATION_MS` window. The captured
 * audio is the authority on how long a meeting is, and it can run a millisecond
 * past the wall clock that timed the recording (or measure nothing at all when
 * capture stopped immediately). The bound therefore only has to be a wide sanity
 * range; the schema must never cost a user a finished recording.
 */
const DURATION_CHECK_SQL = `duration_ms BETWEEN 0 AND ${MAX_AUDIO_DURATION_MS}`;

/** The v1 bound, kept verbatim so historical migrations stay reproducible. */
const V1_DURATION_CHECK_SQL = "duration_ms BETWEEN 0 AND 14400000";

const MEETINGS_V2_TEMPLATE = `
CREATE TABLE __MEETINGS_TABLE__ (
  meeting_id          TEXT PRIMARY KEY,
  origin              TEXT NOT NULL
                      CHECK (origin IN ('import', 'recording')),
  title               TEXT NOT NULL
                      CHECK (length(title) BETWEEN 1 AND 200),
  source_name         TEXT NOT NULL
                      CHECK (length(source_name) BETWEEN 1 AND 255),
  source_format       TEXT NOT NULL
                      CHECK (source_format IN ('wav', 'm4a', 'mp3')),
  source_size_bytes   INTEGER
                      CHECK (source_size_bytes IS NULL OR
                             source_size_bytes BETWEEN 1 AND 524288000),
  source_sha256       TEXT
                      CHECK (
                        source_sha256 IS NULL OR
                        (length(source_sha256) = 64 AND
                         source_sha256 NOT GLOB '*[^0-9a-f]*')
                      ),
  duration_ms         INTEGER
                      CHECK (duration_ms IS NULL OR
                             __DURATION_CHECK__),

  status              TEXT NOT NULL
                      CHECK (status IN (
                        'recording', 'processing', 'completed', 'empty', 'partial',
                        'failed', 'cancelled', 'deleting'
                      )),
  committed_status    TEXT
                      CHECK (committed_status IN ('completed', 'empty', 'partial')),
  transcript_version  INTEGER NOT NULL DEFAULT 0
                      CHECK (transcript_version >= 0),
  result_reason       TEXT
                      CHECK (result_reason IS NULL OR length(result_reason) <= 100),
  engine_fingerprint  TEXT
                      CHECK (
                        engine_fingerprint IS NULL OR
                        (length(engine_fingerprint) = 64 AND
                         engine_fingerprint NOT GLOB '*[^0-9a-f]*')
                      ),

  active_run_id       TEXT
                      CHECK (active_run_id IS NULL OR
                             length(active_run_id) BETWEEN 1 AND 100),
  run_kind            TEXT
                      CHECK (run_kind IN ('import', 'retranscribe', 'recording')),
  error_code          TEXT
                      CHECK (error_code IS NULL OR length(error_code) <= 100),
  error_stage         TEXT
                      CHECK (error_stage IS NULL OR length(error_stage) <= 100),

  created_at_ms       INTEGER NOT NULL CHECK (created_at_ms > 0),
  updated_at_ms       INTEGER NOT NULL
                      CHECK (updated_at_ms >= created_at_ms),
__RECORDING_TIME_COLUMNS__

  CHECK (origin = 'recording' OR source_size_bytes IS NOT NULL),
  CHECK (
    (committed_status IS NULL AND transcript_version = 0 AND
     engine_fingerprint IS NULL) OR
    (committed_status IS NOT NULL AND transcript_version >= 1 AND
     engine_fingerprint IS NOT NULL)
  ),
  CHECK (
    status NOT IN ('completed', 'empty', 'partial') OR
    status = committed_status
  ),
  CHECK (
    status NOT IN ('recording', 'processing') OR
    (active_run_id IS NOT NULL AND run_kind IS NOT NULL)
  ),
  CHECK (
    status IN ('recording', 'processing') OR
    (active_run_id IS NULL AND run_kind IS NULL)
  ),
  CHECK (status <> 'recording' OR run_kind = 'recording'),
  CHECK (run_kind <> 'recording' OR origin = 'recording'),
  CHECK (
    status NOT IN ('failed', 'cancelled') OR error_code IS NOT NULL
  )
) STRICT;
`;

const RECORDING_TIME_COLUMNS_SQL = `  recording_started_at_ms INTEGER
                      CHECK (
                        recording_started_at_ms IS NULL OR
                        (origin = 'recording' AND
                         recording_started_at_ms >= created_at_ms)
                      ),
  recording_ended_at_ms INTEGER
                      CHECK (
                        recording_ended_at_ms IS NULL OR
                        (origin = 'recording' AND
                         recording_started_at_ms IS NOT NULL AND
                         recording_ended_at_ms >= recording_started_at_ms)
                      ),`;

const MEETING_INDEXES_V2_SQL = `
CREATE UNIQUE INDEX idx_one_active_run
ON meetings((1))
WHERE status IN ('recording', 'processing');

CREATE INDEX idx_meetings_recent
ON meetings(created_at_ms DESC, meeting_id DESC);

CREATE INDEX idx_meetings_status
ON meetings(status);
`;

const TRANSCRIPT_SCHEMA_SQL = `
CREATE TABLE segments (
  segment_pk          INTEGER PRIMARY KEY,
  meeting_id          TEXT NOT NULL
                      REFERENCES meetings(meeting_id) ON DELETE CASCADE,
  transcript_version  INTEGER NOT NULL CHECK (transcript_version >= 1),
  seq                 INTEGER NOT NULL CHECK (seq >= 0),
  start_ms            INTEGER NOT NULL CHECK (start_ms >= 0),
  end_ms              INTEGER NOT NULL CHECK (end_ms >= start_ms),
  speaker_label       TEXT NOT NULL
                      CHECK (length(speaker_label) BETWEEN 1 AND 32),
  text                TEXT NOT NULL CHECK (length(text) BETWEEN 1 AND 20000),
  UNIQUE (meeting_id, transcript_version, seq)
) STRICT;

CREATE VIRTUAL TABLE segments_fts USING fts5(
  text,
  content = 'segments',
  content_rowid = 'segment_pk',
  tokenize = 'trigram'
);

CREATE TRIGGER segments_ai AFTER INSERT ON segments BEGIN
  INSERT INTO segments_fts(rowid, text) VALUES (new.segment_pk, new.text);
END;

CREATE TRIGGER segments_ad AFTER DELETE ON segments BEGIN
  INSERT INTO segments_fts(segments_fts, rowid, text)
  VALUES ('delete', old.segment_pk, old.text);
END;

CREATE TRIGGER segments_au AFTER UPDATE ON segments BEGIN
  INSERT INTO segments_fts(segments_fts, rowid, text)
  VALUES ('delete', old.segment_pk, old.text);
  INSERT INTO segments_fts(rowid, text) VALUES (new.segment_pk, new.text);
END;
`;

function meetingsTableSql(
  tableName: "meetings" | "meetings_v2" | "meetings_v7",
  includeRecordingTimes = false,
  durationCheck: string = DURATION_CHECK_SQL,
): string {
  return MEETINGS_V2_TEMPLATE
    .replace("__MEETINGS_TABLE__", tableName)
    .replace("__DURATION_CHECK__", durationCheck)
    .replace(
      "__RECORDING_TIME_COLUMNS__",
      includeRecordingTimes ? RECORDING_TIME_COLUMNS_SQL : "",
    );
}

export const SCHEMA_V2_SQL = `
${meetingsTableSql("meetings")}
${MEETING_INDEXES_V2_SQL}
${TRANSCRIPT_SCHEMA_SQL}
PRAGMA user_version = 2;
`;

export const SCHEMA_V3_SQL = `
${meetingsTableSql("meetings", true)}
${MEETING_INDEXES_V2_SQL}
${TRANSCRIPT_SCHEMA_SQL}
PRAGMA user_version = 3;
`;

export const MIGRATE_SCHEMA_V1_TO_V2_SQL = `
${meetingsTableSql("meetings_v2", false, V1_DURATION_CHECK_SQL)}

INSERT INTO meetings_v2 (
  meeting_id, origin, title, source_name, source_format, source_size_bytes,
  source_sha256, duration_ms, status, committed_status, transcript_version,
  result_reason, engine_fingerprint, active_run_id, run_kind, error_code,
  error_stage, created_at_ms, updated_at_ms
)
SELECT
  meeting_id, 'import', title, source_name, source_format, source_size_bytes,
  source_sha256, duration_ms, status, committed_status, transcript_version,
  result_reason, engine_fingerprint, active_run_id, run_kind, error_code,
  error_stage, created_at_ms, updated_at_ms
FROM meetings;

DROP TABLE meetings;
ALTER TABLE meetings_v2 RENAME TO meetings;

${MEETING_INDEXES_V2_SQL}
PRAGMA user_version = 2;
`;

export const MIGRATE_SCHEMA_V2_TO_V3_SQL = `
ALTER TABLE meetings ADD COLUMN recording_started_at_ms INTEGER
  CHECK (
    recording_started_at_ms IS NULL OR
    (origin = 'recording' AND recording_started_at_ms >= created_at_ms)
  );
ALTER TABLE meetings ADD COLUMN recording_ended_at_ms INTEGER
  CHECK (
    recording_ended_at_ms IS NULL OR
    (origin = 'recording' AND recording_started_at_ms IS NOT NULL AND
     recording_ended_at_ms >= recording_started_at_ms)
  );
PRAGMA user_version = 3;
`;


export const MIGRATE_SCHEMA_V3_TO_V4_SQL = `
ALTER TABLE meetings ADD COLUMN run_identity TEXT CHECK (length(run_identity) <= 1024);
ALTER TABLE meetings ADD COLUMN transcript_identity TEXT CHECK (length(transcript_identity) <= 1024);
PRAGMA user_version = 4;
`;

export const SCHEMA_V4_SQL = `${SCHEMA_V3_SQL}${MIGRATE_SCHEMA_V3_TO_V4_SQL}`;

const OKF_INGESTION_SCHEMA_SQL = `
CREATE TABLE okf_ingestion (
  meeting_id          TEXT NOT NULL
                      REFERENCES meetings(meeting_id) ON DELETE CASCADE,
  transcript_version  INTEGER NOT NULL CHECK (transcript_version >= 0),
  directory           TEXT NOT NULL
                      CHECK (length(directory) BETWEEN 1 AND 1024),
  state               TEXT NOT NULL
                      CHECK (state IN ('running', 'succeeded', 'failed')),
  attempt             INTEGER NOT NULL CHECK (attempt >= 1),
  started_at_ms       INTEGER NOT NULL CHECK (started_at_ms > 0),
  finished_at_ms      INTEGER
                      CHECK (finished_at_ms IS NULL OR finished_at_ms > 0),
  error_code          TEXT
                      CHECK (error_code IS NULL OR length(error_code) BETWEEN 1 AND 100),
  error_message       TEXT
                      CHECK (error_message IS NULL OR length(error_message) BETWEEN 1 AND 500),
  PRIMARY KEY (meeting_id, transcript_version, directory),
  CHECK (state <> 'failed' OR error_code IS NOT NULL),
  CHECK (state = 'running' OR finished_at_ms IS NOT NULL),
  CHECK (
    state <> 'running' OR
    (finished_at_ms IS NULL AND error_code IS NULL AND error_message IS NULL)
  )
) STRICT;

CREATE INDEX idx_okf_ingestion_latest
ON okf_ingestion(meeting_id, started_at_ms DESC, attempt DESC);
`;

export const MIGRATE_SCHEMA_V4_TO_V5_SQL = `
${OKF_INGESTION_SCHEMA_SQL}
PRAGMA user_version = 5;
`;

export const SCHEMA_V5_SQL = `${SCHEMA_V4_SQL}${MIGRATE_SCHEMA_V4_TO_V5_SQL}`;

/**
 * A user-assigned display name for one label of one meeting. The primary key
 * already serves lookups by meeting, so no extra index is needed.
 */
const SPEAKER_NAMES_SCHEMA_SQL = `
CREATE TABLE meeting_speaker_names (
  meeting_id  TEXT NOT NULL
              REFERENCES meetings(meeting_id) ON DELETE CASCADE,
  label       TEXT NOT NULL CHECK (length(label) BETWEEN 1 AND 120),
  name        TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  PRIMARY KEY (meeting_id, label)
) STRICT;
`;

export const MIGRATE_SCHEMA_V5_TO_V6_SQL = `
${SPEAKER_NAMES_SCHEMA_SQL}
PRAGMA user_version = 6;
`;

export const SCHEMA_V6_SQL = `${SCHEMA_V5_SQL}${MIGRATE_SCHEMA_V5_TO_V6_SQL}`;

/**
 * The `meetings` columns that the v2 table body declares, in v6 order. The
 * `run_identity` / `transcript_identity` columns arrive later by `ALTER TABLE`
 * (v4) and are carried across by the migration below.
 */
const MEETINGS_BODY_COLUMN_LIST_SQL = `
  meeting_id, origin, title, source_name, source_format, source_size_bytes,
  source_sha256, duration_ms, status, committed_status, transcript_version,
  result_reason, engine_fingerprint, active_run_id, run_kind, error_code,
  error_stage, created_at_ms, updated_at_ms,
  recording_started_at_ms, recording_ended_at_ms`;

/**
 * Widens the `duration_ms` bound with one table rebuild. Columns, indexes and
 * rows survive; only the CHECK that encoded the old four-hour ceiling changes.
 */
export const MIGRATE_SCHEMA_V6_TO_V7_SQL = `
${meetingsTableSql("meetings_v7", true)}${MIGRATE_SCHEMA_V3_TO_V4_SQL.replace(/ALTER TABLE meetings /g, "ALTER TABLE meetings_v7 ")
  .replace("PRAGMA user_version = 4;", "")}
INSERT INTO meetings_v7 (${MEETINGS_BODY_COLUMN_LIST_SQL}, run_identity, transcript_identity)
SELECT ${MEETINGS_BODY_COLUMN_LIST_SQL}, run_identity, transcript_identity
FROM meetings;

DROP TABLE meetings;
ALTER TABLE meetings_v7 RENAME TO meetings;

${MEETING_INDEXES_V2_SQL}
PRAGMA user_version = 7;
`;

export const SCHEMA_V7_SQL = `${SCHEMA_V6_SQL}${MIGRATE_SCHEMA_V6_TO_V7_SQL}`;

/**
 * Total time a recording spent paused. The stored recording span is captured
 * time, so the paused total is what explains the wall time the meeting did not
 * use; it is bounded by the maximum recording duration, not by the span,
 * because a pause long enough to exceed the span is still a real pause.
 */
export const MIGRATE_SCHEMA_V7_TO_V8_SQL = `
ALTER TABLE meetings ADD COLUMN paused_ms INTEGER
  CHECK (
    paused_ms IS NULL OR
    (origin = 'recording' AND recording_started_at_ms IS NOT NULL AND
     paused_ms BETWEEN 0 AND ${MAX_AUDIO_DURATION_MS})
  );
PRAGMA user_version = 8;
`;

/**
 * A fresh database runs the same tail migrations a stored one does, so the
 * `paused_ms` column is added exactly once, by MIGRATE_SCHEMA_V7_TO_V8_SQL,
 * and a V7 table never has to be rebuilt.
 */
export const SCHEMA_V8_SQL = `${SCHEMA_V7_SQL}${MIGRATE_SCHEMA_V7_TO_V8_SQL}`;
const AUDIO_DELETED_AT_COLUMN_SQL = `
ALTER TABLE meetings ADD COLUMN audio_deleted_at_ms INTEGER
  CHECK (
    audio_deleted_at_ms IS NULL OR
    (audio_deleted_at_ms > 0 AND audio_deleted_at_ms >= created_at_ms)
  )
`;

/**
 * Recording the removal of managed audio is a fact the rows must keep telling
 * after the bytes are gone: without it a retranscription would fail with a
 * generic storage error, and a panel could not distinguish "never had audio"
 * from "audio was deleted on purpose".
 */
export const MIGRATE_SCHEMA_V8_TO_V9_SQL = `
${AUDIO_DELETED_AT_COLUMN_SQL};
PRAGMA user_version = 9;
`;

/**
 * Fresh install from the last shipped schema: every later step runs in order,
 * so a new database and a migrating one end on the identical table.
 */
export const SCHEMA_V9_SQL = `${SCHEMA_V6_SQL}${MIGRATE_SCHEMA_V6_TO_V7_SQL}${MIGRATE_SCHEMA_V7_TO_V8_SQL}${MIGRATE_SCHEMA_V8_TO_V9_SQL}`;
