-- Who chose the current patient mode: nobody yet (''), the owner, or the installer's
-- install-time rehearsal (synthetic patients only). Only the owner can change it after.
ALTER TABLE bm_patient_mode ADD COLUMN chosen_by TEXT NOT NULL DEFAULT '' CHECK(chosen_by IN ('','owner','installer'));
UPDATE bm_patient_mode SET chosen_by='owner' WHERE owner_version>0 OR owner_id<>'';
