-- One immutable original per referral, kept under the chart document's retention rules.
ALTER TABLE bm_chart_documents ADD COLUMN referral_id TEXT REFERENCES bm_referrals(id);
CREATE UNIQUE INDEX bm_chart_documents_referral ON bm_chart_documents(referral_id) WHERE referral_id IS NOT NULL;
CREATE TRIGGER bm_chart_document_referral_patient BEFORE INSERT ON bm_chart_documents
 WHEN NEW.referral_id IS NOT NULL AND (
  NEW.document_type <> 'referral' OR NEW.mime <> 'application/pdf' OR
  NOT EXISTS(SELECT 1 FROM bm_referrals WHERE id=NEW.referral_id AND client_id=NEW.client_id)
 )
 BEGIN SELECT RAISE(ABORT,'referral_document_mismatch'); END;

-- A fax follows its own referral's episode, even when the episode opens later.
DROP TRIGGER bm_episode_file_document;
CREATE TRIGGER bm_episode_file_document AFTER INSERT ON bm_chart_documents
 WHEN NEW.referral_id IS NULL AND NOT EXISTS(SELECT 1 FROM bm_episode_records WHERE record_kind='document' AND record_id=NEW.id)
  AND (SELECT COUNT(*) FROM bm_episodes WHERE client_id=NEW.client_id AND closed_at IS NULL)=1
 BEGIN INSERT INTO bm_episode_records(record_kind,record_id,client_id,episode_id,assigned_at,assigned_by)
  SELECT 'document',NEW.id,client_id,id,strftime('%Y-%m-%dT%H:%M:%fZ','now'),'only open episode' FROM bm_episodes WHERE client_id=NEW.client_id AND closed_at IS NULL; END;
