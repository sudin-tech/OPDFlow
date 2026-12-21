-- Distinguish API tenant transactions (withTenant) from direct PostgREST
-- requests that present a Realtime JWT.
--
-- Both execute as role `authenticated` with request.jwt.claims set. Only
-- withTenant() sets the transaction-local `app.api_transaction` flag, and
-- restrictive RLS policies require it for tenant read/write beyond the three
-- Postgres Changes publication tables. This prevents a browser holding a
-- Realtime JWT from reading or writing other tenant tables through PostgREST
-- while keeping RLS as the enforcement layer for API transactions.

-- Make the claim helper SECURITY DEFINER with a locked search_path so RLS
-- evaluation works regardless of auth schema grants on the target project.
CREATE OR REPLACE FUNCTION app.claim_text(p_key text)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT nullif(coalesce(auth.jwt(), '{}'::jsonb) ->> p_key, '');
$$;

CREATE OR REPLACE FUNCTION app.is_api_transaction()
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT coalesce(current_setting('app.api_transaction', true), '') = 'true';
$$;

REVOKE ALL ON FUNCTION app.is_api_transaction() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.is_api_transaction() TO authenticated;

-- Tenant tables used only by the API: all commands require the API flag.
DO $$
DECLARE
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY[
    'clinics',
    'clinic_opening_hours',
    'departments',
    'services',
    'clinic_memberships',
    'clinic_invitations',
    'doctor_profiles',
    'patient_profiles',
    'patient_counters',
    'doctor_allocations',
    'queue_counters',
    'queue_events',
    'consultations',
    'prescriptions',
    'prescription_items',
    'lab_tests',
    'lab_orders',
    'lab_order_items',
    'documents',
    'document_shares',
    'audit_logs',
    'realtime_events'
  ] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_table || '_api_transaction_guard', v_table);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR ALL TO authenticated USING (app.is_api_transaction()) WITH CHECK (app.is_api_transaction())',
      v_table || '_api_transaction_guard',
      v_table
    );
  END LOOP;
END
$$;

-- Publication tables: SELECT stays available for Realtime/PostgREST RLS
-- evaluation with the caller's JWT, writes require the API transaction flag.
DROP POLICY IF EXISTS appointments_api_insert_guard ON appointments;
CREATE POLICY appointments_api_insert_guard ON appointments
  AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (app.is_api_transaction());

DROP POLICY IF EXISTS appointments_api_update_guard ON appointments;
CREATE POLICY appointments_api_update_guard ON appointments
  AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (app.is_api_transaction())
  WITH CHECK (app.is_api_transaction());

DROP POLICY IF EXISTS queue_entries_api_insert_guard ON queue_entries;
CREATE POLICY queue_entries_api_insert_guard ON queue_entries
  AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (app.is_api_transaction());

DROP POLICY IF EXISTS queue_entries_api_update_guard ON queue_entries;
CREATE POLICY queue_entries_api_update_guard ON queue_entries
  AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (app.is_api_transaction())
  WITH CHECK (app.is_api_transaction());

DROP POLICY IF EXISTS doctor_availability_api_insert_guard ON doctor_availability;
CREATE POLICY doctor_availability_api_insert_guard ON doctor_availability
  AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (app.is_api_transaction());

DROP POLICY IF EXISTS doctor_availability_api_update_guard ON doctor_availability;
CREATE POLICY doctor_availability_api_update_guard ON doctor_availability
  AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (app.is_api_transaction())
  WITH CHECK (app.is_api_transaction());

DROP POLICY IF EXISTS doctor_availability_api_delete_guard ON doctor_availability;
CREATE POLICY doctor_availability_api_delete_guard ON doctor_availability
  AS RESTRICTIVE FOR DELETE TO authenticated
  USING (app.is_api_transaction());
