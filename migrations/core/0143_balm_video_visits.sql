ALTER TABLE bm_appointments ADD COLUMN visit_mode TEXT NOT NULL DEFAULT 'in_person' CHECK(visit_mode IN ('in_person','video'));
ALTER TABLE bm_appointments ADD COLUMN video_consent_at TEXT;
ALTER TABLE bm_appointments ADD COLUMN video_consent_version TEXT;
ALTER TABLE bm_appointments ADD COLUMN video_location TEXT CHECK(video_location IN ('home','away'));
ALTER TABLE bm_appointments ADD COLUMN video_state TEXT;
ALTER TABLE bm_appointments ADD COLUMN video_started_at TEXT;
ALTER TABLE bm_appointments ADD COLUMN video_ended_at TEXT;

ALTER TABLE bm_payers ADD COLUMN video_modifier TEXT NOT NULL DEFAULT '' CHECK(video_modifier='' OR video_modifier GLOB '[A-Z0-9][A-Z0-9]');

-- Only temporary signaling and admission material lives here. This table is excluded from archives.
CREATE TABLE bm_video_rooms (
  appointment_id TEXT PRIMARY KEY REFERENCES bm_appointments(id) ON DELETE CASCADE,
  clinician_session TEXT NOT NULL,
  invite_hash TEXT UNIQUE,
  patient_hash TEXT UNIQUE,
  offer TEXT,
  answer TEXT,
  clinician_seen_at TEXT NOT NULL,
  patient_seen_at TEXT,
  expires_at TEXT NOT NULL
);
CREATE INDEX bm_video_rooms_expiration ON bm_video_rooms(expires_at);

-- Changing the booking or closing it takes away the room and both credentials.
CREATE TRIGGER bm_video_room_invalidate AFTER UPDATE OF status,practitioner_id,start_at,end_at ON bm_appointments
WHEN OLD.visit_mode='video' AND (NEW.status<>OLD.status OR NEW.practitioner_id<>OLD.practitioner_id OR NEW.start_at<>OLD.start_at OR NEW.end_at<>OLD.end_at)
BEGIN
  UPDATE bm_appointments SET video_ended_at=COALESCE(video_ended_at,strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    WHERE id=NEW.id AND video_consent_at IS NOT NULL;
  DELETE FROM bm_video_rooms WHERE appointment_id=NEW.id;
END;

CREATE TRIGGER bm_video_visit_keep_schedule BEFORE UPDATE OF practitioner_id,start_at,end_at ON bm_appointments
WHEN OLD.video_consent_at IS NOT NULL AND (NEW.practitioner_id<>OLD.practitioner_id OR NEW.start_at<>OLD.start_at OR NEW.end_at<>OLD.end_at)
BEGIN
  SELECT RAISE(ABORT,'consented_video_cannot_move');
END;
