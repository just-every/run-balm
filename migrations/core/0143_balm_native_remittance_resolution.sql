-- Preserve the held line and its original deposit when it posts to a Balm claim.
ALTER TABLE bm_remittance_suspense ADD COLUMN resolved_native_claim TEXT REFERENCES bm_claims(id)
  CHECK(resolved_native_claim IS NULL OR (import_id IS NOT NULL AND resolved_claim IS NULL));
