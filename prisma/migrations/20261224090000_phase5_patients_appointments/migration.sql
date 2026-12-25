-- Phase 5: patients and appointments.
--
-- Adds the appointment cancellation reason, and a clinic-scoped idempotency
-- ledger used by retry-safe create endpoints. The ledger is written inside the
-- same tenant transaction as the business change so failed transactions leave
-- no claim behind.

ALTER TABLE appointments
  ADD COLUMN cancel_reason text;

ALTER TABLE appointments
  ADD CONSTRAINT appointments_cancel_reason_length
  CHECK (cancel_reason IS NULL OR char_length(cancel_reason) <= 500);

CREATE TABLE idempotency_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  scope text NOT NULL,
  key text NOT NULL,
  request_hash text NOT NULL,
  status text NOT NULL DEFAULT 'IN_PROGRESS',
  response_json jsonb,
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  updated_at timestamptz(6) NOT NULL DEFAULT now(),
  CONSTRAINT idempotency_keys_scope_not_blank CHECK (char_length(btrim(scope)) > 0),
  CONSTRAINT idempotency_keys_key_length CHECK (char_length(key) BETWEEN 8 AND 128),
  CONSTRAINT idempotency_keys_status CHECK (status IN ('IN_PROGRESS', 'COMPLETED')),
  CONSTRAINT idempotency_keys_clinic_scope_key UNIQUE (clinic_id, scope, key)
);

CREATE INDEX idempotency_keys_clinic_created_idx
  ON idempotency_keys (clinic_id, created_at);

-- Only API tenant transactions may use the ledger; browser JWTs cannot.
ALTER TABLE idempotency_keys ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON idempotency_keys FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON idempotency_keys TO authenticated;

CREATE POLICY idempotency_keys_clinic_writers ON idempotency_keys
  FOR ALL TO authenticated
  USING (
    clinic_id = app.jwt_clinic_id()
    AND app.has_clinic_role('CLINIC_ADMIN', 'NURSE', 'RECEPTIONIST')
  )
  WITH CHECK (
    clinic_id = app.jwt_clinic_id()
    AND app.has_clinic_role('CLINIC_ADMIN', 'NURSE', 'RECEPTIONIST')
  );

CREATE POLICY idempotency_keys_api_transaction_guard ON idempotency_keys
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (app.is_api_transaction())
  WITH CHECK (app.is_api_transaction());
