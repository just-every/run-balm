-- Compare bank EFTs only to remittances with recorded electronic payment evidence.
-- Pre-existing imports can recover this field from an exact replay of their 835.
ALTER TABLE bm_insurance_imports ADD COLUMN payment_method TEXT;
