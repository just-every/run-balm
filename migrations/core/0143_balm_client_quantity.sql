ALTER TABLE bm_clients ADD COLUMN local_quantity INTEGER
  CHECK (local_quantity IS NULL OR (typeof(local_quantity) = 'integer' AND local_quantity BETWEEN 0 AND 10000000));
