ALTER TABLE bm_outcome_attempts ADD COLUMN followup_queued_at TEXT;

CREATE INDEX bm_outcome_schedules_due ON bm_outcome_schedules(next_due, id) WHERE stopped_at IS NULL;
CREATE INDEX bm_outcome_attempts_contact ON bm_outcome_attempts(client_id, attempted_at);
CREATE INDEX bm_outcome_attempts_followup_due ON bm_outcome_attempts(attempted_at, id)
  WHERE kind='initial' AND state='accepted' AND followup_queued_at IS NULL;
