-- A due policy can need review before its 270 inquiry can be prepared.
CREATE TABLE bm_eligibility_cohort_blockers (
  batch_id TEXT NOT NULL REFERENCES bm_eligibility_cohorts(id),
  policy_id TEXT NOT NULL REFERENCES bm_policies(id),
  client_id TEXT NOT NULL REFERENCES bm_clients(id),
  PRIMARY KEY(batch_id,policy_id)
);
CREATE TRIGGER bm_eligibility_cohort_blockers_epoch_insert AFTER INSERT ON bm_eligibility_cohort_blockers
BEGIN UPDATE bm_retention_epoch SET version=version+1 WHERE id=1; END;
CREATE TRIGGER bm_eligibility_cohort_blockers_epoch_delete AFTER DELETE ON bm_eligibility_cohort_blockers
BEGIN UPDATE bm_retention_epoch SET version=version+1 WHERE id=1; END;
