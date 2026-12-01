-- Practice-level originals for comparing a whole EFT deposit with its remittance and books.
CREATE TABLE bm_finance_eft_originals (
 id TEXT PRIMARY KEY, payer_id TEXT NOT NULL REFERENCES bm_payers(id),
 kind TEXT NOT NULL CHECK(kind IN ('deposit','accounting')),
 trace TEXT NOT NULL, reference TEXT NOT NULL,
 amount_cents INTEGER NOT NULL CHECK(amount_cents>0), occurred_on TEXT NOT NULL,
 evidence TEXT NOT NULL, recorded_by TEXT NOT NULL, recorded_at TEXT NOT NULL,
 UNIQUE(payer_id,kind,reference)
);
CREATE INDEX bm_finance_eft_month ON bm_finance_eft_originals(kind,occurred_on,payer_id,trace);
CREATE INDEX bm_finance_eft_trace ON bm_finance_eft_originals(payer_id,trace);
CREATE TRIGGER bm_finance_eft_fixed BEFORE UPDATE ON bm_finance_eft_originals BEGIN
 SELECT RAISE(ABORT,'original_record_is_immutable');
END;
CREATE TRIGGER bm_finance_eft_kept BEFORE DELETE ON bm_finance_eft_originals BEGIN
 SELECT RAISE(ABORT,'finance_original_kept');
END;

ALTER TABLE bm_insurance_imports ADD COLUMN payment_on TEXT;
CREATE INDEX bm_cob_adjudications_era ON bm_cob_adjudications(source_id) WHERE source_kind='835';
