-- A fax follows its referral and a signed scan follows its plan. Only
-- standalone chart documents inherit the patient's sole open episode.
DROP TRIGGER bm_episode_file_document;
CREATE TRIGGER bm_episode_file_document AFTER INSERT ON bm_chart_documents
 WHEN NEW.referral_id IS NULL AND NEW.signed_plan_id IS NULL
  AND NOT EXISTS(SELECT 1 FROM bm_episode_records WHERE record_kind='document' AND record_id=NEW.id)
  AND (SELECT COUNT(*) FROM bm_episodes WHERE client_id=NEW.client_id AND closed_at IS NULL)=1
 BEGIN INSERT INTO bm_episode_records(record_kind,record_id,client_id,episode_id,assigned_at,assigned_by)
  SELECT 'document',NEW.id,client_id,id,strftime('%Y-%m-%dT%H:%M:%fZ','now'),'only open episode' FROM bm_episodes WHERE client_id=NEW.client_id AND closed_at IS NULL; END;
