ALTER TABLE bm_eligibility_cohorts ADD COLUMN source TEXT NOT NULL DEFAULT 'manual' CHECK(source IN ('manual','scheduled'));
CREATE UNIQUE INDEX bm_eligibility_scheduled_cohort_once ON bm_eligibility_cohorts(kind,service_date) WHERE source='scheduled';
