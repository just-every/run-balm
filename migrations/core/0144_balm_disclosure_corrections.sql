-- Earlier disclosures remain valid with no correction link.
ALTER TABLE bm_disclosures ADD COLUMN corrects_id TEXT REFERENCES bm_disclosures(id);
CREATE INDEX bm_disclosures_corrects ON bm_disclosures(corrects_id) WHERE corrects_id IS NOT NULL;

CREATE TRIGGER bm_disclosures_correction_scope BEFORE INSERT ON bm_disclosures
 WHEN NEW.corrects_id IS NOT NULL AND NOT EXISTS (
   SELECT 1 FROM bm_disclosures original
   WHERE original.id=NEW.corrects_id AND original.client_id=NEW.client_id AND original.corrects_id IS NULL
 )
 BEGIN SELECT RAISE(ABORT,'disclosure_original_not_found'); END;
