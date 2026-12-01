-- Keep restored event and attempt history without permitting old events to send.
ALTER TABLE bm_integration_events ADD COLUMN delivery_authority INTEGER NOT NULL DEFAULT 1
 CHECK(delivery_authority IN (0,1));
CREATE INDEX bm_integration_event_review ON bm_integration_events(created_at DESC,id DESC)
 WHERE delivery_authority=1;
