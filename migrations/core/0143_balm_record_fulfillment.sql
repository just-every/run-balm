-- A partial portal release keeps the original request open. Separate owner
-- documentation closes it without changing the released package or its dates.
ALTER TABLE bm_record_requests ADD COLUMN completed_at TEXT;
ALTER TABLE bm_record_requests ADD COLUMN completed_by TEXT;
ALTER TABLE bm_record_requests ADD COLUMN delivered_on TEXT;
ALTER TABLE bm_record_requests ADD COLUMN completion_details TEXT CHECK (
 (completed_at IS NULL AND completed_by IS NULL AND delivered_on IS NULL AND completion_details IS NULL)
 OR (released_at IS NOT NULL AND completed_at IS NOT NULL AND completed_by IS NOT NULL
     AND delivered_on IS NOT NULL AND completion_details IS NOT NULL AND length(trim(completion_details)) BETWEEN 1 AND 500)
);

-- Older clinics can already have several partial releases for the same
-- patient. Preserve each deadline and keep all of those requests open.
CREATE INDEX bm_record_request_pending ON bm_record_requests(client_id,due_at,id) WHERE completed_at IS NULL;

DROP TRIGGER bm_record_request_fixed;
CREATE TRIGGER bm_record_request_fixed BEFORE UPDATE ON bm_record_requests
 WHEN NEW.id IS NOT OLD.id OR NEW.client_id IS NOT OLD.client_id OR NEW.requested_at IS NOT OLD.requested_at
 OR NEW.due_at IS NOT OLD.due_at OR OLD.completed_at IS NOT NULL
 OR (OLD.released_at IS NULL AND NEW.completed_at IS NOT NULL)
 OR (OLD.released_at IS NOT NULL AND (NEW.completed_at IS NULL OR NEW.released_at IS NOT OLD.released_at
     OR NEW.released_by IS NOT OLD.released_by OR NEW.package_id IS NOT OLD.package_id))
 BEGIN SELECT RAISE(ABORT,'record_request_fixed'); END;
