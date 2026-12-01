-- Keep the existing portal rows and their retention identities while admitting print handoffs.
DROP TRIGGER bm_letter_identity_fixed;
DROP TRIGGER bm_letter_episode_fixed;
DROP TRIGGER bm_letter_episode_insert;
DROP TRIGGER bm_letter_deliveries_kept;
DROP TRIGGER bm_letter_deliveries_epoch_delete;

CREATE TABLE bm_letter_deliveries_saved AS
 SELECT rowid AS delivery_rowid,letter_id,document_id,client_id,channel,delivered_at,delivered_by,sha256 FROM bm_letter_deliveries;
DROP TABLE bm_letter_deliveries;
CREATE TABLE bm_letter_deliveries (
 letter_id TEXT PRIMARY KEY REFERENCES bm_clinical_letters(id),
 document_id TEXT UNIQUE NOT NULL REFERENCES bm_chart_documents(id),
 client_id TEXT NOT NULL REFERENCES bm_clients(id),
 channel TEXT NOT NULL CHECK(channel IN ('portal','print')),
 delivered_at TEXT NOT NULL, delivered_by TEXT NOT NULL, sha256 TEXT NOT NULL
);
INSERT INTO bm_letter_deliveries(rowid,letter_id,document_id,client_id,channel,delivered_at,delivered_by,sha256)
 SELECT delivery_rowid,letter_id,document_id,client_id,channel,delivered_at,delivered_by,sha256 FROM bm_letter_deliveries_saved;
DROP TABLE bm_letter_deliveries_saved;

CREATE TRIGGER bm_letter_identity_fixed BEFORE UPDATE ON bm_clinical_letters
 WHEN NEW.id IS NOT OLD.id OR NEW.client_id IS NOT OLD.client_id OR NEW.episode_id IS NOT OLD.episode_id OR NEW.note_id IS NOT OLD.note_id OR NEW.author_id IS NOT OLD.author_id OR NEW.author_email IS NOT OLD.author_email OR NEW.snapshot IS NOT OLD.snapshot OR NEW.created_at IS NOT OLD.created_at OR EXISTS(SELECT 1 FROM bm_letter_deliveries WHERE letter_id=OLD.id)
 BEGIN SELECT RAISE(ABORT,'letter_original_fixed'); END;
CREATE TRIGGER bm_letter_delivery_fixed BEFORE UPDATE ON bm_letter_deliveries
 BEGIN SELECT RAISE(ABORT,'letter_original_fixed'); END;
CREATE TRIGGER bm_letter_delivery_patient BEFORE INSERT ON bm_letter_deliveries
 WHEN NOT EXISTS(
  SELECT 1 FROM bm_clinical_letters l JOIN bm_chart_documents d ON d.id=NEW.document_id
  WHERE l.id=NEW.letter_id AND l.client_id=NEW.client_id AND d.client_id=l.client_id
   AND d.sha256=l.sha256 AND NEW.sha256=l.sha256 AND d.content_base64=l.content_base64
   AND CASE WHEN JSON_EXTRACT(l.snapshot,'$.kind')='discharge'
     THEN NEW.channel='print' AND l.episode_id IS NOT NULL AND LENGTH(TRIM(JSON_EXTRACT(l.snapshot,'$.recipient')))>0
     ELSE NEW.channel='portal' END
 )
 BEGIN SELECT RAISE(ABORT,'letter_original_mismatch'); END;
CREATE TRIGGER bm_letter_deliveries_kept BEFORE DELETE ON bm_letter_deliveries
 WHEN NOT EXISTS(SELECT 1 FROM bm_retention_scope s JOIN bm_retention_permits p ON p.preview_id=s.preview_id WHERE s.table_name='bm_letter_deliveries' AND s.record_rowid=OLD.rowid)
 BEGIN SELECT RAISE(ABORT,'letter_requires_retention_review'); END;
CREATE TRIGGER bm_letter_deliveries_epoch_insert AFTER INSERT ON bm_letter_deliveries
 BEGIN UPDATE bm_retention_epoch SET version=version+1 WHERE id=1; END;
CREATE TRIGGER bm_letter_deliveries_epoch_update AFTER UPDATE ON bm_letter_deliveries
 BEGIN UPDATE bm_retention_epoch SET version=version+1 WHERE id=1; END;
CREATE TRIGGER bm_letter_deliveries_epoch_delete AFTER DELETE ON bm_letter_deliveries
 BEGIN UPDATE bm_retention_epoch SET version=version+1 WHERE id=1; END;
CREATE TRIGGER bm_letter_episode_fixed BEFORE UPDATE ON bm_episode_records
 WHEN OLD.record_kind='document' AND NEW.episode_id IS NOT OLD.episode_id AND EXISTS(SELECT 1 FROM bm_letter_deliveries WHERE document_id=OLD.record_id)
 BEGIN SELECT RAISE(ABORT,'letter_original_fixed'); END;
CREATE TRIGGER bm_letter_episode_insert BEFORE INSERT ON bm_episode_records
 WHEN NEW.record_kind='document' AND EXISTS(SELECT 1 FROM bm_letter_deliveries d JOIN bm_clinical_letters l ON l.id=d.letter_id WHERE d.document_id=NEW.record_id AND l.episode_id IS NOT NEW.episode_id)
 BEGIN SELECT RAISE(ABORT,'letter_original_fixed'); END;

-- A reviewed original can join its source episode after discharge. Other new
-- records still need an open episode, and the existing move guard stays in force.
DROP TRIGGER bm_episode_record_open;
CREATE TRIGGER bm_episode_record_open BEFORE INSERT ON bm_episode_records
 WHEN NOT EXISTS(
  SELECT 1 FROM bm_episodes e WHERE e.id=NEW.episode_id AND e.client_id=NEW.client_id AND (
   e.closed_at IS NULL OR (NEW.record_kind='document' AND EXISTS(
    SELECT 1 FROM bm_letter_deliveries d JOIN bm_clinical_letters l ON l.id=d.letter_id
    WHERE d.document_id=NEW.record_id AND d.client_id=NEW.client_id AND d.channel='print' AND l.episode_id=e.id
   ))
  )
 )
 BEGIN SELECT RAISE(ABORT,'episode_not_open'); END;
