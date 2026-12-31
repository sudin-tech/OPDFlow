-- Phase 10: sanitized waiting-room display snapshot.
--
-- Display broadcasts are enqueued inside tenant transactions (including doctor
-- consultations), where queue_entries RLS only exposes the doctor's own or
-- unassigned entries. This SECURITY DEFINER helper returns only the sanitized
-- fields already exposed by GET /api/public/display/:slug (token numbers,
-- status, priority, room and doctor display labels), scoped to the clinic and
-- clinic day supplied by the server. No patient rows or identifiers are read.
--
-- Direct PostgREST calls present JWT claims, so they must be API tenant
-- transactions for the claiming clinic; the unauthenticated public display
-- endpoint calls the helper from the server connection with no claims set.

CREATE OR REPLACE FUNCTION app.load_display_queue_rows(p_clinic_id uuid, p_counter_date date)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_result jsonb;
BEGIN
  IF p_clinic_id IS NULL OR p_counter_date IS NULL THEN
    RETURN jsonb_build_object('current', '[]'::jsonb, 'waiting', '[]'::jsonb);
  END IF;

  IF nullif(current_setting('request.jwt.claims', true), '') IS NOT NULL THEN
    IF NOT app.is_authenticated_jwt()
       OR NOT app.is_api_transaction()
       OR app.jwt_clinic_id() IS NULL
       OR app.jwt_clinic_id() <> p_clinic_id THEN
      RAISE EXCEPTION 'not authorized' USING ERRCODE = '42501';
    END IF;
  END IF;

  SELECT jsonb_build_object(
    'current', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'tokenNumber', c.token_number,
          'status', c.status::text,
          'priority', c.priority::text,
          'roomLabel', c.room_label,
          'doctorLabel', c.doctor_label,
          'calledAt', c.called_at,
          'startedAt', c.started_at
        )
        ORDER BY c.started_at DESC NULLS FIRST, c.called_at DESC NULLS FIRST, c.token_number ASC
      )
      FROM (
        SELECT
          qe.token_number,
          qe.status,
          qe.priority,
          COALESCE(d.name, s.name) AS room_label,
          cm.display_name AS doctor_label,
          qe.called_at,
          qe.started_at
        FROM public.queue_entries qe
        LEFT JOIN public.departments d ON d.id = qe.department_id
        LEFT JOIN public.services s ON s.id = qe.service_id
        LEFT JOIN public.doctor_profiles dp ON dp.id = qe.assigned_doctor_id
        LEFT JOIN public.clinic_memberships cm ON cm.id = dp.membership_id
        WHERE qe.clinic_id = p_clinic_id
          AND qe.counter_date = p_counter_date
          AND qe.status IN ('CALLED', 'IN_CONSULTATION')
        ORDER BY qe.started_at DESC NULLS FIRST, qe.called_at DESC NULLS FIRST, qe.token_number ASC
        LIMIT 3
      ) c
    ), '[]'::jsonb),
    'waiting', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'id', w.id,
          'tokenNumber', w.token_number,
          'status', w.status::text,
          'priority', w.priority::text,
          'waitingSince', w.waiting_since,
          'carriedWaitSeconds', w.carried_wait_seconds
        )
      )
      FROM (
        SELECT
          qe.id,
          qe.token_number,
          qe.status,
          qe.priority,
          qe.waiting_since,
          qe.carried_wait_seconds
        FROM public.queue_entries qe
        WHERE qe.clinic_id = p_clinic_id
          AND qe.counter_date = p_counter_date
          AND qe.status = 'WAITING'
        ORDER BY qe.waiting_since ASC, qe.token_number ASC
        LIMIT 200
      ) w
    ), '[]'::jsonb)
  )
  INTO v_result;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION app.load_display_queue_rows(uuid, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.load_display_queue_rows(uuid, date) TO authenticated;
