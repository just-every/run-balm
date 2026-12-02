ALTER TABLE bm_movein_notes ADD COLUMN source_provenance TEXT CHECK(source_provenance IS NULL OR json_valid(source_provenance));
ALTER TABLE bm_movein_records ADD COLUMN silent_appointment INTEGER NOT NULL DEFAULT 0 CHECK(silent_appointment IN (0,1));
CREATE INDEX bm_movein_silent_appointments ON bm_movein_records(target_id) WHERE silent_appointment=1;
