-- Measure results are frozen with the first qualifying signature for an encounter.
CREATE TABLE bm_mips_results (
  note_id TEXT PRIMARY KEY NOT NULL REFERENCES bm_notes(id),
  appointment_id TEXT NOT NULL REFERENCES bm_appointments(id),
  practitioner_id TEXT NOT NULL REFERENCES bm_staff(id),
  measure_id TEXT NOT NULL,
  performance_year INTEGER NOT NULL,
  service_date TEXT NOT NULL,
  outcome_code TEXT,
  result TEXT NOT NULL CHECK(result IN ('met','not_met','exception','unreported')),
  CHECK((outcome_code IS NULL) = (result = 'unreported')),
  UNIQUE (appointment_id,practitioner_id,measure_id,performance_year)
);
CREATE INDEX bm_mips_results_report ON bm_mips_results(measure_id,performance_year,practitioner_id,service_date);
CREATE TRIGGER bm_mips_results_fixed BEFORE UPDATE ON bm_mips_results
BEGIN SELECT RAISE(ABORT,'signed_measure_result_locked'); END;
CREATE TRIGGER bm_mips_results_kept BEFORE DELETE ON bm_mips_results WHEN NOT EXISTS(
  SELECT 1 FROM bm_retention_scope s JOIN bm_retention_permits p ON p.preview_id=s.preview_id
  WHERE s.table_name='bm_mips_results' AND s.record_rowid=OLD.rowid
)
BEGIN SELECT RAISE(ABORT,'signed_measure_result_requires_retention_review'); END;
