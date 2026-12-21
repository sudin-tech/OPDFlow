-- OPDFlow security baseline
--
-- This migration adds what Prisma cannot express:
--   * extensions, exclusion constraints, partial unique indexes and checks
--   * tenant/staff RLS policies for API transactions running as `authenticated`
--   * realtime topic authorization on `realtime.messages`
--   * grants and the limited Postgres Changes publication
--
-- It expects the Supabase-managed `auth` schema/functions and the `realtime`
-- schema. For local PostgreSQL testing, scripts/local-supabase-shim.sql creates
-- compatible test-only stand-ins before migrations run.

CREATE EXTENSION IF NOT EXISTS btree_gist;

-- ---------------------------------------------------------------------------
-- Business constraints
-- ---------------------------------------------------------------------------

ALTER TABLE appointments
  ADD CONSTRAINT appointments_no_overlap_active
  EXCLUDE USING gist (
    doctor_id WITH =,
    tstzrange(scheduled_start, scheduled_end, '[)') WITH &&
  )
  WHERE (status IN ('SCHEDULED', 'CONFIRMED', 'CHECKED_IN', 'IN_CONSULTATION'));

ALTER TABLE appointments
  ADD CONSTRAINT appointments_time_order CHECK (scheduled_end > scheduled_start);

ALTER TABLE clinic_opening_hours
  ADD CONSTRAINT clinic_opening_hours_day CHECK (day_of_week BETWEEN 0 AND 6),
  ADD CONSTRAINT clinic_opening_hours_time_order CHECK (is_closed OR opens_at < closes_at);

ALTER TABLE services
  ADD CONSTRAINT services_duration CHECK (default_duration_minutes BETWEEN 5 AND 480),
  ADD CONSTRAINT services_price CHECK (price IS NULL OR price >= 0);

ALTER TABLE doctor_profiles
  ADD CONSTRAINT doctor_profiles_consultation_minutes CHECK (consultation_minutes > 0);

ALTER TABLE doctor_availability
  ADD CONSTRAINT doctor_availability_day CHECK (day_of_week BETWEEN 0 AND 6),
  ADD CONSTRAINT doctor_availability_slot CHECK (slot_minutes BETWEEN 5 AND 240),
  ADD CONSTRAINT doctor_availability_time_order CHECK (start_time < end_time);

ALTER TABLE patient_counters
  ADD CONSTRAINT patient_counters_next_value CHECK (next_value > 0);

ALTER TABLE queue_counters
  ADD CONSTRAINT queue_counters_next_value CHECK (next_value > 0);

ALTER TABLE queue_entries
  ADD CONSTRAINT queue_entries_token_positive CHECK (token_number > 0),
  ADD CONSTRAINT queue_entries_carried_wait CHECK (carried_wait_seconds >= 0),
  ADD CONSTRAINT queue_entries_version_positive CHECK (version > 0);

ALTER TABLE queue_events
  ADD CONSTRAINT queue_events_type_not_blank CHECK (length(btrim(type)) > 0);

ALTER TABLE doctor_allocations
  ADD CONSTRAINT doctor_allocations_load_non_negative CHECK (load_score IS NULL OR load_score >= 0);

ALTER TABLE documents
  ADD CONSTRAINT documents_size_positive CHECK (size_bytes > 0);

ALTER TABLE document_shares
  ADD CONSTRAINT document_shares_max_accesses CHECK (max_accesses IS NULL OR max_accesses > 0),
  ADD CONSTRAINT document_shares_access_count CHECK (access_count >= 0);

-- One active queue entry per appointment and per patient/clinic. Re-entries are
-- new rows linked through reentry_of_id; the superseded row is no longer active.
CREATE UNIQUE INDEX queue_entries_one_active_per_appointment
  ON queue_entries (appointment_id)
  WHERE appointment_id IS NOT NULL
    AND status IN ('WAITING', 'CALLED', 'IN_CONSULTATION');

CREATE UNIQUE INDEX queue_entries_one_active_per_patient
  ON queue_entries (clinic_id, patient_id)
  WHERE status IN ('WAITING', 'CALLED', 'IN_CONSULTATION');

CREATE UNIQUE INDEX clinic_invitations_pending_email
  ON clinic_invitations (clinic_id, lower(email))
  WHERE accepted_at IS NULL AND revoked_at IS NULL;

-- ---------------------------------------------------------------------------
-- JWT claim helpers
-- ---------------------------------------------------------------------------

CREATE SCHEMA IF NOT EXISTS app;

CREATE OR REPLACE FUNCTION app.claim_text(p_key text)
RETURNS text
LANGUAGE sql
STABLE
AS $$
  SELECT nullif(coalesce(auth.jwt(), '{}'::jsonb) ->> p_key, '');
$$;

CREATE OR REPLACE FUNCTION app.try_uuid(p_value text)
RETURNS uuid
LANGUAGE plpgsql
IMMUTABLE
AS $$
BEGIN
  IF p_value IS NULL
     OR p_value !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RETURN NULL;
  END IF;
  RETURN p_value::uuid;
EXCEPTION WHEN others THEN
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION app.jwt_sub()
RETURNS uuid
LANGUAGE sql
STABLE
AS $$
  SELECT app.try_uuid(app.claim_text('sub'));
$$;

CREATE OR REPLACE FUNCTION app.jwt_clinic_id()
RETURNS uuid
LANGUAGE sql
STABLE
AS $$
  SELECT app.try_uuid(app.claim_text('clinic_id'));
$$;

CREATE OR REPLACE FUNCTION app.jwt_app_role()
RETURNS text
LANGUAGE sql
STABLE
AS $$
  SELECT app.claim_text('app_role');
$$;

CREATE OR REPLACE FUNCTION app.jwt_doctor_id()
RETURNS uuid
LANGUAGE sql
STABLE
AS $$
  SELECT app.try_uuid(app.claim_text('doctor_id'));
$$;

CREATE OR REPLACE FUNCTION app.is_authenticated_jwt()
RETURNS boolean
LANGUAGE sql
STABLE
AS $$
  SELECT app.claim_text('role') = 'authenticated';
$$;

CREATE OR REPLACE FUNCTION app.has_clinic_role(VARIADIC p_roles text[])
RETURNS boolean
LANGUAGE sql
STABLE
AS $$
  SELECT app.is_authenticated_jwt()
    AND app.jwt_clinic_id() IS NOT NULL
    AND app.jwt_app_role() = ANY (p_roles);
$$;

CREATE OR REPLACE FUNCTION app.is_platform_super_admin()
RETURNS boolean
LANGUAGE sql
STABLE
AS $$
  SELECT app.is_authenticated_jwt()
    AND app.jwt_app_role() = 'SUPER_ADMIN'
    AND app.claim_text('clinic_id') IS NULL;
$$;

-- Topic authorization is the only place that decides whether a Realtime
-- channel is readable. It is deny-by-default and never raises for malformed
-- client input.
CREATE OR REPLACE FUNCTION app.can_access_topic(p_topic text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_parts text[];
  v_clinic_part uuid;
  v_doctor_part uuid;
  v_role text := app.jwt_app_role();
  v_clinic uuid := app.jwt_clinic_id();
  v_sub uuid := app.jwt_sub();
  v_doctor uuid := app.jwt_doctor_id();
BEGIN
  IF p_topic IS NULL OR length(p_topic) > 200 OR NOT app.is_authenticated_jwt() THEN
    RETURN false;
  END IF;

  IF p_topic = 'platform:clinics' THEN
    RETURN app.is_platform_super_admin();
  END IF;

  IF p_topic LIKE 'user:%' THEN
    RETURN v_sub IS NOT NULL AND p_topic = 'user:' || v_sub::text;
  END IF;

  IF p_topic NOT LIKE 'clinic:%' THEN
    RETURN false;
  END IF;

  v_parts := string_to_array(p_topic, ':');
  IF array_length(v_parts, 1) IS NULL OR array_length(v_parts, 1) < 3 OR v_parts[1] <> 'clinic' THEN
    RETURN false;
  END IF;

  v_clinic_part := app.try_uuid(v_parts[2]);
  IF v_clinic_part IS NULL OR v_clinic IS NULL OR v_clinic_part <> v_clinic THEN
    RETURN false;
  END IF;

  IF array_length(v_parts, 1) = 3 THEN
    CASE v_parts[3]
      WHEN 'queue' THEN
        RETURN v_role IN ('CLINIC_ADMIN', 'DOCTOR', 'NURSE', 'RECEPTIONIST');
      WHEN 'appointments' THEN
        RETURN v_role IN ('CLINIC_ADMIN', 'DOCTOR', 'NURSE', 'RECEPTIONIST');
      WHEN 'clinical' THEN
        RETURN v_role IN ('CLINIC_ADMIN', 'DOCTOR', 'NURSE');
      WHEN 'lab' THEN
        RETURN v_role IN ('CLINIC_ADMIN', 'DOCTOR', 'NURSE', 'LAB_TECHNICIAN');
      WHEN 'presence' THEN
        RETURN v_role IN ('CLINIC_ADMIN', 'DOCTOR', 'NURSE', 'RECEPTIONIST', 'LAB_TECHNICIAN');
      WHEN 'display' THEN
        RETURN v_role IN ('CLINIC_ADMIN', 'DOCTOR', 'NURSE', 'RECEPTIONIST', 'LAB_TECHNICIAN');
      ELSE
        RETURN false;
    END CASE;
  END IF;

  IF array_length(v_parts, 1) = 4 AND v_parts[3] = 'doctor' THEN
    v_doctor_part := app.try_uuid(v_parts[4]);
    IF v_doctor_part IS NULL THEN
      RETURN false;
    END IF;
    IF v_role = 'CLINIC_ADMIN' THEN
      RETURN true;
    END IF;
    RETURN v_role = 'DOCTOR' AND v_doctor IS NOT NULL AND v_doctor = v_doctor_part;
  END IF;

  RETURN false;
END;
$$;

REVOKE ALL ON FUNCTION app.claim_text(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.try_uuid(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.jwt_sub() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.jwt_clinic_id() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.jwt_app_role() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.jwt_doctor_id() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.is_authenticated_jwt() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.has_clinic_role(text[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.is_platform_super_admin() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.can_access_topic(text) FROM PUBLIC;

GRANT USAGE ON SCHEMA app TO authenticated;
GRANT EXECUTE ON FUNCTION app.claim_text(text) TO authenticated;
GRANT EXECUTE ON FUNCTION app.try_uuid(text) TO authenticated;
GRANT EXECUTE ON FUNCTION app.jwt_sub() TO authenticated;
GRANT EXECUTE ON FUNCTION app.jwt_clinic_id() TO authenticated;
GRANT EXECUTE ON FUNCTION app.jwt_app_role() TO authenticated;
GRANT EXECUTE ON FUNCTION app.jwt_doctor_id() TO authenticated;
GRANT EXECUTE ON FUNCTION app.is_authenticated_jwt() TO authenticated;
GRANT EXECUTE ON FUNCTION app.has_clinic_role(text[]) TO authenticated;
GRANT EXECUTE ON FUNCTION app.is_platform_super_admin() TO authenticated;
GRANT EXECUTE ON FUNCTION app.can_access_topic(text) TO authenticated;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;

-- Tenant tables used by the API under `withTenant`. RLS below restricts rows.
GRANT SELECT, UPDATE ON clinics TO authenticated;
GRANT SELECT, INSERT, UPDATE ON
  clinic_memberships,
  clinic_invitations,
  doctor_profiles,
  patient_profiles,
  patient_counters,
  appointments,
  queue_counters,
  queue_entries,
  doctor_allocations,
  consultations,
  prescriptions,
  lab_tests,
  lab_orders,
  lab_order_items,
  documents,
  document_shares,
  audit_logs
TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON
  clinic_opening_hours,
  departments,
  services,
  doctor_availability,
  prescription_items
TO authenticated;
GRANT SELECT, INSERT ON queue_events TO authenticated;
GRANT INSERT ON realtime_events TO authenticated;

-- Service-only tables deliberately receive no grants:
-- auth_*, user_preferences, notifications, document_share_accesses,
-- and any future platform-only table.

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------

ALTER TABLE auth_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE auth_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE auth_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE auth_verifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE clinics ENABLE ROW LEVEL SECURITY;
ALTER TABLE clinic_opening_hours ENABLE ROW LEVEL SECURITY;
ALTER TABLE departments ENABLE ROW LEVEL SECURITY;
ALTER TABLE services ENABLE ROW LEVEL SECURITY;
ALTER TABLE clinic_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE clinic_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE doctor_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE doctor_availability ENABLE ROW LEVEL SECURITY;
ALTER TABLE patient_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE patient_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE appointments ENABLE ROW LEVEL SECURITY;
ALTER TABLE queue_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE queue_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE doctor_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE queue_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE consultations ENABLE ROW LEVEL SECURITY;
ALTER TABLE prescriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE prescription_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE lab_tests ENABLE ROW LEVEL SECURITY;
ALTER TABLE lab_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE lab_order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE document_shares ENABLE ROW LEVEL SECURITY;
ALTER TABLE document_share_accesses ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE realtime_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;

-- clinics --------------------------------------------------------------------
DROP POLICY IF EXISTS clinics_select_staff ON clinics;
CREATE POLICY clinics_select_staff ON clinics
  FOR SELECT TO authenticated
  USING (id = app.jwt_clinic_id() AND app.has_clinic_role(
    'CLINIC_ADMIN', 'DOCTOR', 'NURSE', 'RECEPTIONIST', 'LAB_TECHNICIAN'
  ));

DROP POLICY IF EXISTS clinics_update_admin ON clinics;
CREATE POLICY clinics_update_admin ON clinics
  FOR UPDATE TO authenticated
  USING (id = app.jwt_clinic_id() AND app.has_clinic_role('CLINIC_ADMIN'))
  WITH CHECK (id = app.jwt_clinic_id() AND app.has_clinic_role('CLINIC_ADMIN'));

-- clinic_opening_hours -------------------------------------------------------
DROP POLICY IF EXISTS clinic_opening_hours_select_staff ON clinic_opening_hours;
CREATE POLICY clinic_opening_hours_select_staff ON clinic_opening_hours
  FOR SELECT TO authenticated
  USING (clinic_id = app.jwt_clinic_id() AND app.has_clinic_role(
    'CLINIC_ADMIN', 'DOCTOR', 'NURSE', 'RECEPTIONIST', 'LAB_TECHNICIAN'
  ));

DROP POLICY IF EXISTS clinic_opening_hours_write_admin ON clinic_opening_hours;
CREATE POLICY clinic_opening_hours_write_admin ON clinic_opening_hours
  FOR ALL TO authenticated
  USING (clinic_id = app.jwt_clinic_id() AND app.has_clinic_role('CLINIC_ADMIN'))
  WITH CHECK (clinic_id = app.jwt_clinic_id() AND app.has_clinic_role('CLINIC_ADMIN'));

-- departments ----------------------------------------------------------------
DROP POLICY IF EXISTS departments_select_staff ON departments;
CREATE POLICY departments_select_staff ON departments
  FOR SELECT TO authenticated
  USING (clinic_id = app.jwt_clinic_id() AND app.has_clinic_role(
    'CLINIC_ADMIN', 'DOCTOR', 'NURSE', 'RECEPTIONIST', 'LAB_TECHNICIAN'
  ));

DROP POLICY IF EXISTS departments_write_admin ON departments;
CREATE POLICY departments_write_admin ON departments
  FOR ALL TO authenticated
  USING (clinic_id = app.jwt_clinic_id() AND app.has_clinic_role('CLINIC_ADMIN'))
  WITH CHECK (clinic_id = app.jwt_clinic_id() AND app.has_clinic_role('CLINIC_ADMIN'));

-- services -------------------------------------------------------------------
DROP POLICY IF EXISTS services_select_staff ON services;
CREATE POLICY services_select_staff ON services
  FOR SELECT TO authenticated
  USING (clinic_id = app.jwt_clinic_id() AND app.has_clinic_role(
    'CLINIC_ADMIN', 'DOCTOR', 'NURSE', 'RECEPTIONIST', 'LAB_TECHNICIAN'
  ));

DROP POLICY IF EXISTS services_write_admin ON services;
CREATE POLICY services_write_admin ON services
  FOR ALL TO authenticated
  USING (clinic_id = app.jwt_clinic_id() AND app.has_clinic_role('CLINIC_ADMIN'))
  WITH CHECK (clinic_id = app.jwt_clinic_id() AND app.has_clinic_role('CLINIC_ADMIN'));

-- clinic_memberships ---------------------------------------------------------
DROP POLICY IF EXISTS clinic_memberships_select_admin ON clinic_memberships;
CREATE POLICY clinic_memberships_select_admin ON clinic_memberships
  FOR SELECT TO authenticated
  USING (clinic_id = app.jwt_clinic_id() AND app.has_clinic_role('CLINIC_ADMIN'));

DROP POLICY IF EXISTS clinic_memberships_write_admin ON clinic_memberships;
CREATE POLICY clinic_memberships_write_admin ON clinic_memberships
  FOR ALL TO authenticated
  USING (clinic_id = app.jwt_clinic_id() AND app.has_clinic_role('CLINIC_ADMIN'))
  WITH CHECK (clinic_id = app.jwt_clinic_id() AND app.has_clinic_role('CLINIC_ADMIN'));

-- clinic_invitations ---------------------------------------------------------
DROP POLICY IF EXISTS clinic_invitations_select_admin ON clinic_invitations;
CREATE POLICY clinic_invitations_select_admin ON clinic_invitations
  FOR SELECT TO authenticated
  USING (clinic_id = app.jwt_clinic_id() AND app.has_clinic_role('CLINIC_ADMIN'));

DROP POLICY IF EXISTS clinic_invitations_write_admin ON clinic_invitations;
CREATE POLICY clinic_invitations_write_admin ON clinic_invitations
  FOR ALL TO authenticated
  USING (clinic_id = app.jwt_clinic_id() AND app.has_clinic_role('CLINIC_ADMIN'))
  WITH CHECK (clinic_id = app.jwt_clinic_id() AND app.has_clinic_role('CLINIC_ADMIN'));

-- doctor_profiles ------------------------------------------------------------
DROP POLICY IF EXISTS doctor_profiles_select_staff ON doctor_profiles;
CREATE POLICY doctor_profiles_select_staff ON doctor_profiles
  FOR SELECT TO authenticated
  USING (clinic_id = app.jwt_clinic_id() AND app.has_clinic_role(
    'CLINIC_ADMIN', 'DOCTOR', 'NURSE', 'RECEPTIONIST', 'LAB_TECHNICIAN'
  ));

DROP POLICY IF EXISTS doctor_profiles_insert_admin ON doctor_profiles;
CREATE POLICY doctor_profiles_insert_admin ON doctor_profiles
  FOR INSERT TO authenticated
  WITH CHECK (clinic_id = app.jwt_clinic_id() AND app.has_clinic_role('CLINIC_ADMIN'));

DROP POLICY IF EXISTS doctor_profiles_update_admin_or_self ON doctor_profiles;
CREATE POLICY doctor_profiles_update_admin_or_self ON doctor_profiles
  FOR UPDATE TO authenticated
  USING (
    clinic_id = app.jwt_clinic_id()
    AND (app.has_clinic_role('CLINIC_ADMIN') OR id = app.jwt_doctor_id())
  )
  WITH CHECK (
    clinic_id = app.jwt_clinic_id()
    AND (app.has_clinic_role('CLINIC_ADMIN') OR id = app.jwt_doctor_id())
  );

-- doctor_availability --------------------------------------------------------
DROP POLICY IF EXISTS doctor_availability_select_staff ON doctor_availability;
CREATE POLICY doctor_availability_select_staff ON doctor_availability
  FOR SELECT TO authenticated
  USING (clinic_id = app.jwt_clinic_id() AND app.has_clinic_role(
    'CLINIC_ADMIN', 'DOCTOR', 'NURSE', 'RECEPTIONIST', 'LAB_TECHNICIAN'
  ));

DROP POLICY IF EXISTS doctor_availability_write_admin_or_self ON doctor_availability;
CREATE POLICY doctor_availability_write_admin_or_self ON doctor_availability
  FOR ALL TO authenticated
  USING (
    clinic_id = app.jwt_clinic_id()
    AND (app.has_clinic_role('CLINIC_ADMIN') OR doctor_id = app.jwt_doctor_id())
  )
  WITH CHECK (
    clinic_id = app.jwt_clinic_id()
    AND (app.has_clinic_role('CLINIC_ADMIN') OR doctor_id = app.jwt_doctor_id())
  );

-- patient_profiles -----------------------------------------------------------
DROP POLICY IF EXISTS patient_profiles_select_clinic_staff ON patient_profiles;
CREATE POLICY patient_profiles_select_clinic_staff ON patient_profiles
  FOR SELECT TO authenticated
  USING (clinic_id = app.jwt_clinic_id() AND app.has_clinic_role(
    'CLINIC_ADMIN', 'DOCTOR', 'NURSE', 'RECEPTIONIST'
  ));

DROP POLICY IF EXISTS patient_profiles_insert_front_desk ON patient_profiles;
CREATE POLICY patient_profiles_insert_front_desk ON patient_profiles
  FOR INSERT TO authenticated
  WITH CHECK (clinic_id = app.jwt_clinic_id() AND app.has_clinic_role(
    'CLINIC_ADMIN', 'NURSE', 'RECEPTIONIST'
  ));

DROP POLICY IF EXISTS patient_profiles_update_clinic_staff ON patient_profiles;
CREATE POLICY patient_profiles_update_clinic_staff ON patient_profiles
  FOR UPDATE TO authenticated
  USING (clinic_id = app.jwt_clinic_id() AND app.has_clinic_role(
    'CLINIC_ADMIN', 'DOCTOR', 'NURSE', 'RECEPTIONIST'
  ))
  WITH CHECK (clinic_id = app.jwt_clinic_id() AND app.has_clinic_role(
    'CLINIC_ADMIN', 'DOCTOR', 'NURSE', 'RECEPTIONIST'
  ));

-- patient_counters -----------------------------------------------------------
DROP POLICY IF EXISTS patient_counters_front_desk ON patient_counters;
CREATE POLICY patient_counters_front_desk ON patient_counters
  FOR ALL TO authenticated
  USING (clinic_id = app.jwt_clinic_id() AND app.has_clinic_role(
    'CLINIC_ADMIN', 'NURSE', 'RECEPTIONIST'
  ))
  WITH CHECK (clinic_id = app.jwt_clinic_id() AND app.has_clinic_role(
    'CLINIC_ADMIN', 'NURSE', 'RECEPTIONIST'
  ));

-- appointments ---------------------------------------------------------------
DROP POLICY IF EXISTS appointments_select_by_role ON appointments;
CREATE POLICY appointments_select_by_role ON appointments
  FOR SELECT TO authenticated
  USING (
    clinic_id = app.jwt_clinic_id()
    AND (
      app.has_clinic_role('CLINIC_ADMIN', 'NURSE', 'RECEPTIONIST')
      OR (app.has_clinic_role('DOCTOR') AND doctor_id = app.jwt_doctor_id())
    )
  );

DROP POLICY IF EXISTS appointments_insert_by_role ON appointments;
CREATE POLICY appointments_insert_by_role ON appointments
  FOR INSERT TO authenticated
  WITH CHECK (
    clinic_id = app.jwt_clinic_id()
    AND (
      app.has_clinic_role('CLINIC_ADMIN', 'NURSE', 'RECEPTIONIST')
      OR (app.has_clinic_role('DOCTOR') AND doctor_id = app.jwt_doctor_id())
    )
  );

DROP POLICY IF EXISTS appointments_update_by_role ON appointments;
CREATE POLICY appointments_update_by_role ON appointments
  FOR UPDATE TO authenticated
  USING (
    clinic_id = app.jwt_clinic_id()
    AND (
      app.has_clinic_role('CLINIC_ADMIN', 'NURSE', 'RECEPTIONIST')
      OR (app.has_clinic_role('DOCTOR') AND doctor_id = app.jwt_doctor_id())
    )
  )
  WITH CHECK (
    clinic_id = app.jwt_clinic_id()
    AND (
      app.has_clinic_role('CLINIC_ADMIN', 'NURSE', 'RECEPTIONIST')
      OR (app.has_clinic_role('DOCTOR') AND doctor_id = app.jwt_doctor_id())
    )
  );

-- queue_counters -------------------------------------------------------------
DROP POLICY IF EXISTS queue_counters_clinic_staff ON queue_counters;
CREATE POLICY queue_counters_clinic_staff ON queue_counters
  FOR SELECT TO authenticated
  USING (clinic_id = app.jwt_clinic_id() AND app.has_clinic_role(
    'CLINIC_ADMIN', 'DOCTOR', 'NURSE', 'RECEPTIONIST'
  ));

DROP POLICY IF EXISTS queue_counters_write_front_desk ON queue_counters;
CREATE POLICY queue_counters_write_front_desk ON queue_counters
  FOR ALL TO authenticated
  USING (clinic_id = app.jwt_clinic_id() AND app.has_clinic_role(
    'CLINIC_ADMIN', 'NURSE', 'RECEPTIONIST'
  ))
  WITH CHECK (clinic_id = app.jwt_clinic_id() AND app.has_clinic_role(
    'CLINIC_ADMIN', 'NURSE', 'RECEPTIONIST'
  ));

-- queue_entries --------------------------------------------------------------
DROP POLICY IF EXISTS queue_entries_select_by_role ON queue_entries;
CREATE POLICY queue_entries_select_by_role ON queue_entries
  FOR SELECT TO authenticated
  USING (
    clinic_id = app.jwt_clinic_id()
    AND (
      app.has_clinic_role('CLINIC_ADMIN', 'NURSE', 'RECEPTIONIST')
      OR (
        app.has_clinic_role('DOCTOR')
        AND (assigned_doctor_id IS NULL OR assigned_doctor_id = app.jwt_doctor_id())
      )
    )
  );

DROP POLICY IF EXISTS queue_entries_insert_front_desk ON queue_entries;
CREATE POLICY queue_entries_insert_front_desk ON queue_entries
  FOR INSERT TO authenticated
  WITH CHECK (clinic_id = app.jwt_clinic_id() AND app.has_clinic_role(
    'CLINIC_ADMIN', 'NURSE', 'RECEPTIONIST'
  ));

DROP POLICY IF EXISTS queue_entries_update_by_role ON queue_entries;
CREATE POLICY queue_entries_update_by_role ON queue_entries
  FOR UPDATE TO authenticated
  USING (
    clinic_id = app.jwt_clinic_id()
    AND (
      app.has_clinic_role('CLINIC_ADMIN', 'NURSE', 'RECEPTIONIST')
      OR (app.has_clinic_role('DOCTOR') AND assigned_doctor_id = app.jwt_doctor_id())
    )
  )
  WITH CHECK (
    clinic_id = app.jwt_clinic_id()
    AND (
      app.has_clinic_role('CLINIC_ADMIN', 'NURSE', 'RECEPTIONIST')
      OR (app.has_clinic_role('DOCTOR') AND assigned_doctor_id = app.jwt_doctor_id())
    )
  );

-- doctor_allocations ---------------------------------------------------------
DROP POLICY IF EXISTS doctor_allocations_select_by_role ON doctor_allocations;
CREATE POLICY doctor_allocations_select_by_role ON doctor_allocations
  FOR SELECT TO authenticated
  USING (
    clinic_id = app.jwt_clinic_id()
    AND (
      app.has_clinic_role('CLINIC_ADMIN', 'NURSE', 'RECEPTIONIST')
      OR (app.has_clinic_role('DOCTOR') AND doctor_id = app.jwt_doctor_id())
    )
  );

DROP POLICY IF EXISTS doctor_allocations_write_by_role ON doctor_allocations;
CREATE POLICY doctor_allocations_write_by_role ON doctor_allocations
  FOR ALL TO authenticated
  USING (
    clinic_id = app.jwt_clinic_id()
    AND (
      app.has_clinic_role('CLINIC_ADMIN', 'NURSE', 'RECEPTIONIST')
      OR (app.has_clinic_role('DOCTOR') AND doctor_id = app.jwt_doctor_id())
    )
  )
  WITH CHECK (
    clinic_id = app.jwt_clinic_id()
    AND (
      app.has_clinic_role('CLINIC_ADMIN', 'NURSE', 'RECEPTIONIST')
      OR (app.has_clinic_role('DOCTOR') AND doctor_id = app.jwt_doctor_id())
    )
  );

-- queue_events ---------------------------------------------------------------
DROP POLICY IF EXISTS queue_events_select_by_role ON queue_events;
CREATE POLICY queue_events_select_by_role ON queue_events
  FOR SELECT TO authenticated
  USING (clinic_id = app.jwt_clinic_id() AND app.has_clinic_role(
    'CLINIC_ADMIN', 'DOCTOR', 'NURSE', 'RECEPTIONIST'
  ));

DROP POLICY IF EXISTS queue_events_insert_by_role ON queue_events;
CREATE POLICY queue_events_insert_by_role ON queue_events
  FOR INSERT TO authenticated
  WITH CHECK (clinic_id = app.jwt_clinic_id() AND app.has_clinic_role(
    'CLINIC_ADMIN', 'DOCTOR', 'NURSE', 'RECEPTIONIST'
  ));

-- consultations --------------------------------------------------------------
DROP POLICY IF EXISTS consultations_select_clinical ON consultations;
CREATE POLICY consultations_select_clinical ON consultations
  FOR SELECT TO authenticated
  USING (
    clinic_id = app.jwt_clinic_id()
    AND (
      app.has_clinic_role('NURSE')
      OR (app.has_clinic_role('DOCTOR') AND doctor_id = app.jwt_doctor_id())
    )
  );

DROP POLICY IF EXISTS consultations_insert_doctor ON consultations;
CREATE POLICY consultations_insert_doctor ON consultations
  FOR INSERT TO authenticated
  WITH CHECK (
    clinic_id = app.jwt_clinic_id()
    AND app.has_clinic_role('DOCTOR')
    AND doctor_id = app.jwt_doctor_id()
  );

DROP POLICY IF EXISTS consultations_update_clinical ON consultations;
CREATE POLICY consultations_update_clinical ON consultations
  FOR UPDATE TO authenticated
  USING (
    clinic_id = app.jwt_clinic_id()
    AND (
      app.has_clinic_role('NURSE')
      OR (app.has_clinic_role('DOCTOR') AND doctor_id = app.jwt_doctor_id())
    )
  )
  WITH CHECK (
    clinic_id = app.jwt_clinic_id()
    AND (
      app.has_clinic_role('NURSE')
      OR (app.has_clinic_role('DOCTOR') AND doctor_id = app.jwt_doctor_id())
    )
  );

-- prescriptions --------------------------------------------------------------
DROP POLICY IF EXISTS prescriptions_doctor_own ON prescriptions;
CREATE POLICY prescriptions_doctor_own ON prescriptions
  FOR ALL TO authenticated
  USING (
    clinic_id = app.jwt_clinic_id()
    AND app.has_clinic_role('DOCTOR')
    AND EXISTS (
      SELECT 1 FROM consultations c
      WHERE c.id = prescriptions.consultation_id
        AND c.clinic_id = app.jwt_clinic_id()
        AND c.doctor_id = app.jwt_doctor_id()
    )
  )
  WITH CHECK (
    clinic_id = app.jwt_clinic_id()
    AND app.has_clinic_role('DOCTOR')
    AND EXISTS (
      SELECT 1 FROM consultations c
      WHERE c.id = prescriptions.consultation_id
        AND c.clinic_id = app.jwt_clinic_id()
        AND c.doctor_id = app.jwt_doctor_id()
    )
  );

-- prescription_items ---------------------------------------------------------
DROP POLICY IF EXISTS prescription_items_doctor_own ON prescription_items;
CREATE POLICY prescription_items_doctor_own ON prescription_items
  FOR ALL TO authenticated
  USING (
    clinic_id = app.jwt_clinic_id()
    AND app.has_clinic_role('DOCTOR')
    AND EXISTS (
      SELECT 1
      FROM prescriptions p
      JOIN consultations c ON c.id = p.consultation_id
      WHERE p.id = prescription_items.prescription_id
        AND c.clinic_id = app.jwt_clinic_id()
        AND c.doctor_id = app.jwt_doctor_id()
    )
  )
  WITH CHECK (
    clinic_id = app.jwt_clinic_id()
    AND app.has_clinic_role('DOCTOR')
    AND EXISTS (
      SELECT 1
      FROM prescriptions p
      JOIN consultations c ON c.id = p.consultation_id
      WHERE p.id = prescription_items.prescription_id
        AND c.clinic_id = app.jwt_clinic_id()
        AND c.doctor_id = app.jwt_doctor_id()
    )
  );

-- lab_tests ------------------------------------------------------------------
DROP POLICY IF EXISTS lab_tests_select_clinical ON lab_tests;
CREATE POLICY lab_tests_select_clinical ON lab_tests
  FOR SELECT TO authenticated
  USING (clinic_id = app.jwt_clinic_id() AND app.has_clinic_role(
    'CLINIC_ADMIN', 'DOCTOR', 'NURSE', 'LAB_TECHNICIAN'
  ));

DROP POLICY IF EXISTS lab_tests_write_admin_or_lab ON lab_tests;
CREATE POLICY lab_tests_write_admin_or_lab ON lab_tests
  FOR ALL TO authenticated
  USING (clinic_id = app.jwt_clinic_id() AND app.has_clinic_role('CLINIC_ADMIN', 'LAB_TECHNICIAN'))
  WITH CHECK (clinic_id = app.jwt_clinic_id() AND app.has_clinic_role('CLINIC_ADMIN', 'LAB_TECHNICIAN'));

-- lab_orders -----------------------------------------------------------------
DROP POLICY IF EXISTS lab_orders_select_by_role ON lab_orders;
CREATE POLICY lab_orders_select_by_role ON lab_orders
  FOR SELECT TO authenticated
  USING (
    clinic_id = app.jwt_clinic_id()
    AND (
      app.has_clinic_role('CLINIC_ADMIN', 'NURSE', 'LAB_TECHNICIAN')
      OR (app.has_clinic_role('DOCTOR') AND ordered_by = app.jwt_sub())
    )
  );

DROP POLICY IF EXISTS lab_orders_insert_doctor_or_nurse ON lab_orders;
CREATE POLICY lab_orders_insert_doctor_or_nurse ON lab_orders
  FOR INSERT TO authenticated
  WITH CHECK (
    clinic_id = app.jwt_clinic_id()
    AND (
      (app.has_clinic_role('DOCTOR') AND ordered_by = app.jwt_sub())
      OR app.has_clinic_role('NURSE')
    )
  );

DROP POLICY IF EXISTS lab_orders_update_clinical ON lab_orders;
CREATE POLICY lab_orders_update_clinical ON lab_orders
  FOR UPDATE TO authenticated
  USING (
    clinic_id = app.jwt_clinic_id()
    AND (
      app.has_clinic_role('NURSE', 'LAB_TECHNICIAN')
      OR (app.has_clinic_role('DOCTOR') AND ordered_by = app.jwt_sub())
    )
  )
  WITH CHECK (
    clinic_id = app.jwt_clinic_id()
    AND (
      app.has_clinic_role('NURSE', 'LAB_TECHNICIAN')
      OR (app.has_clinic_role('DOCTOR') AND ordered_by = app.jwt_sub())
    )
  );

-- lab_order_items ------------------------------------------------------------
DROP POLICY IF EXISTS lab_order_items_select_by_parent ON lab_order_items;
CREATE POLICY lab_order_items_select_by_parent ON lab_order_items
  FOR SELECT TO authenticated
  USING (
    clinic_id = app.jwt_clinic_id()
    AND EXISTS (SELECT 1 FROM lab_orders lo WHERE lo.id = lab_order_items.lab_order_id)
  );

DROP POLICY IF EXISTS lab_order_items_write_by_parent ON lab_order_items;
CREATE POLICY lab_order_items_write_by_parent ON lab_order_items
  FOR ALL TO authenticated
  USING (
    clinic_id = app.jwt_clinic_id()
    AND EXISTS (SELECT 1 FROM lab_orders lo WHERE lo.id = lab_order_items.lab_order_id)
  )
  WITH CHECK (
    clinic_id = app.jwt_clinic_id()
    AND EXISTS (SELECT 1 FROM lab_orders lo WHERE lo.id = lab_order_items.lab_order_id)
  );

-- documents ------------------------------------------------------------------
DROP POLICY IF EXISTS documents_select_by_role ON documents;
CREATE POLICY documents_select_by_role ON documents
  FOR SELECT TO authenticated
  USING (
    clinic_id = app.jwt_clinic_id()
    AND (
      app.has_clinic_role('CLINIC_ADMIN', 'DOCTOR', 'NURSE')
      OR (app.has_clinic_role('LAB_TECHNICIAN') AND (kind = 'LAB_REPORT' OR lab_order_id IS NOT NULL))
      OR (app.has_clinic_role('RECEPTIONIST') AND kind IN ('CONSENT', 'IDENTITY'))
    )
  );

DROP POLICY IF EXISTS documents_insert_by_role ON documents;
CREATE POLICY documents_insert_by_role ON documents
  FOR INSERT TO authenticated
  WITH CHECK (
    clinic_id = app.jwt_clinic_id()
    AND (
      app.has_clinic_role('CLINIC_ADMIN', 'DOCTOR', 'NURSE')
      OR (app.has_clinic_role('LAB_TECHNICIAN') AND (kind = 'LAB_REPORT' OR lab_order_id IS NOT NULL))
      OR (app.has_clinic_role('RECEPTIONIST') AND kind IN ('CONSENT', 'IDENTITY'))
    )
  );

DROP POLICY IF EXISTS documents_update_by_role ON documents;
CREATE POLICY documents_update_by_role ON documents
  FOR UPDATE TO authenticated
  USING (
    clinic_id = app.jwt_clinic_id()
    AND app.has_clinic_role('CLINIC_ADMIN', 'DOCTOR', 'NURSE')
  )
  WITH CHECK (
    clinic_id = app.jwt_clinic_id()
    AND app.has_clinic_role('CLINIC_ADMIN', 'DOCTOR', 'NURSE')
  );

-- document_shares ------------------------------------------------------------
DROP POLICY IF EXISTS document_shares_clinic_staff ON document_shares;
CREATE POLICY document_shares_clinic_staff ON document_shares
  FOR ALL TO authenticated
  USING (clinic_id = app.jwt_clinic_id() AND app.has_clinic_role(
    'CLINIC_ADMIN', 'DOCTOR', 'NURSE', 'RECEPTIONIST', 'LAB_TECHNICIAN'
  ))
  WITH CHECK (clinic_id = app.jwt_clinic_id() AND app.has_clinic_role(
    'CLINIC_ADMIN', 'DOCTOR', 'NURSE', 'RECEPTIONIST', 'LAB_TECHNICIAN'
  ));

-- audit_logs -----------------------------------------------------------------
DROP POLICY IF EXISTS audit_logs_select_admin ON audit_logs;
CREATE POLICY audit_logs_select_admin ON audit_logs
  FOR SELECT TO authenticated
  USING (clinic_id = app.jwt_clinic_id() AND app.has_clinic_role('CLINIC_ADMIN'));

DROP POLICY IF EXISTS audit_logs_insert_clinic_staff ON audit_logs;
CREATE POLICY audit_logs_insert_clinic_staff ON audit_logs
  FOR INSERT TO authenticated
  WITH CHECK (clinic_id = app.jwt_clinic_id() AND app.has_clinic_role(
    'CLINIC_ADMIN', 'DOCTOR', 'NURSE', 'RECEPTIONIST', 'LAB_TECHNICIAN'
  ));

-- realtime_events ------------------------------------------------------------
DROP POLICY IF EXISTS realtime_events_insert_clinic_staff ON realtime_events;
CREATE POLICY realtime_events_insert_clinic_staff ON realtime_events
  FOR INSERT TO authenticated
  WITH CHECK (clinic_id = app.jwt_clinic_id() AND app.has_clinic_role(
    'CLINIC_ADMIN', 'DOCTOR', 'NURSE', 'RECEPTIONIST', 'LAB_TECHNICIAN'
  ));

-- ---------------------------------------------------------------------------
-- Realtime authorization
-- ---------------------------------------------------------------------------

-- Hosted Supabase already enables RLS on realtime.messages and owns it with
-- `supabase_realtime_admin`. The `postgres` role cannot run ALTER TABLE on it;
-- only policy statements are delegated through supautils. The local shim
-- enables RLS when it creates its stand-in table, so do not ALTER TABLE here.

DROP POLICY IF EXISTS opdflow_realtime_select ON realtime.messages;
CREATE POLICY opdflow_realtime_select ON realtime.messages
  FOR SELECT TO authenticated
  USING (app.can_access_topic(realtime.topic()));

DROP POLICY IF EXISTS opdflow_realtime_presence_insert ON realtime.messages;
CREATE POLICY opdflow_realtime_presence_insert ON realtime.messages
  FOR INSERT TO authenticated
  WITH CHECK (
    extension = 'presence'
    AND app.can_access_topic(realtime.topic())
  );

-- No client broadcast insert, update, or delete policies are created.

-- ---------------------------------------------------------------------------
-- Postgres Changes publication (exactly three hint tables)
-- ---------------------------------------------------------------------------

DO $$
DECLARE
  v_table text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOREACH v_table IN ARRAY ARRAY['appointments', 'queue_entries', 'doctor_availability'] LOOP
      IF NOT EXISTS (
        SELECT 1
        FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime'
          AND schemaname = 'public'
          AND tablename = v_table
      ) THEN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', v_table);
      END IF;
    END LOOP;
  END IF;
END;
$$;
