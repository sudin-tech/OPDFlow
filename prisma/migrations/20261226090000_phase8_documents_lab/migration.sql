-- Phase 8: documents lifecycle, sharing visibility, lab patient summaries, and the documents realtime topic.
--
-- Document uploads are completed by the uploader (including receptionists and lab
-- technicians), so UPDATE must allow the uploader in addition to clinical staff.
-- Lab technicians may also link lab reports to lab orders. The check keeps the
-- row inside the caller's clinic and role shape.

DROP POLICY IF EXISTS documents_update_by_role ON documents;
CREATE POLICY documents_update_by_role ON documents
  FOR UPDATE TO authenticated
  USING (
    clinic_id = app.jwt_clinic_id()
    AND (
      app.has_clinic_role('CLINIC_ADMIN', 'DOCTOR', 'NURSE')
      OR uploaded_by = app.jwt_sub()
      OR (
        app.has_clinic_role('LAB_TECHNICIAN')
        AND (kind = 'LAB_REPORT' OR lab_order_id IS NOT NULL)
      )
    )
  )
  WITH CHECK (
    clinic_id = app.jwt_clinic_id()
    AND (
      app.has_clinic_role('CLINIC_ADMIN', 'DOCTOR', 'NURSE')
      OR uploaded_by = app.jwt_sub()
      OR (
        app.has_clinic_role('LAB_TECHNICIAN')
        AND (kind = 'LAB_REPORT' OR lab_order_id IS NOT NULL)
      )
    )
  );

-- Lab technicians need the minimal patient summary attached to lab orders and
-- document uploads (name, code). The REST API still gates /patients behind
-- patients.read; RLS is the tenant/role boundary, not the UI permission.
DROP POLICY IF EXISTS patient_profiles_select_clinic_staff ON patient_profiles;
CREATE POLICY patient_profiles_select_clinic_staff ON patient_profiles
  FOR SELECT TO authenticated
  USING (
    clinic_id = app.jwt_clinic_id()
    AND app.has_clinic_role('CLINIC_ADMIN', 'DOCTOR', 'NURSE', 'RECEPTIONIST', 'LAB_TECHNICIAN')
    AND app.is_api_transaction()
  );


-- Entity version helper for entities without a version column (documents).
-- Tenant transactions cannot SELECT realtime_events directly, so a narrow
-- SECURITY DEFINER function exposes only the next monotonic event version.
CREATE OR REPLACE FUNCTION app.next_realtime_entity_version(p_entity_type text, p_entity_id uuid)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT (count(*) + 1)::integer
  FROM public.realtime_events
  WHERE entity_type = p_entity_type AND entity_id = p_entity_id;
$$;

REVOKE ALL ON FUNCTION app.next_realtime_entity_version(text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.next_realtime_entity_version(text, uuid) TO authenticated;

-- Documents channel: all five clinic roles may subscribe. Document metadata is
-- still fetched from the REST API, which applies role shaping and doctor panel
-- scoping; broadcasts carry only kind/status.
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
      WHEN 'documents' THEN
        RETURN v_role IN ('CLINIC_ADMIN', 'DOCTOR', 'NURSE', 'RECEPTIONIST', 'LAB_TECHNICIAN');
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

REVOKE ALL ON FUNCTION app.can_access_topic(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.can_access_topic(text) TO authenticated;
