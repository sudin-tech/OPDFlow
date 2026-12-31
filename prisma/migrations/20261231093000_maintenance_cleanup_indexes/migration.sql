-- Maintenance cleanup lookups: stale PENDING documents and expired idempotency keys.
-- No RLS or table changes; indexes only.

CREATE INDEX "documents_status_created_at_idx"
  ON "documents" ("status", "created_at");

CREATE INDEX "idempotency_keys_created_at_idx"
  ON "idempotency_keys" ("created_at");
