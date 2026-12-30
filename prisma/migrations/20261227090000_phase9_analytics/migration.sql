-- Phase 9: clinic-wide aggregate analytics for clinic admins and doctors.
--
-- RLS intentionally limits doctors to their own appointments/allocations/
-- consultations and hides consultations from clinic admins. Analytics needs
-- clinic-wide aggregates (ADR-018) without granting row access. These narrow
-- SECURITY DEFINER functions return aggregate JSON only, never patient rows or
-- clinical content, and only inside an authenticated API transaction for an
-- active CLINIC_ADMIN or DOCTOR of the claiming clinic.

CREATE OR REPLACE FUNCTION app.analytics_guard()
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_clinic uuid;
BEGIN
  IF NOT app.is_authenticated_jwt()
     OR NOT app.is_api_transaction()
     OR NOT app.has_clinic_role('CLINIC_ADMIN', 'DOCTOR') THEN
    RAISE EXCEPTION 'not authorized' USING ERRCODE = '42501';
  END IF;
  v_clinic := app.jwt_clinic_id();
  IF v_clinic IS NULL THEN
    RAISE EXCEPTION 'not authorized' USING ERRCODE = '42501';
  END IF;
  RETURN v_clinic;
END;
$$;

CREATE OR REPLACE FUNCTION app.analytics_overview(
  p_from timestamptz,
  p_to timestamptz,
  p_timezone text
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_clinic uuid := app.analytics_guard();
  v_result jsonb;
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_from >= p_to OR p_timezone IS NULL THEN
    RAISE EXCEPTION 'invalid range' USING ERRCODE = '22023';
  END IF;

  SELECT jsonb_build_object(
    'appointments', (
      SELECT jsonb_build_object(
        'total', count(*),
        'byStatus', jsonb_build_object(
          'REQUESTED', count(*) FILTER (WHERE status = 'REQUESTED'),
          'SCHEDULED', count(*) FILTER (WHERE status = 'SCHEDULED'),
          'CONFIRMED', count(*) FILTER (WHERE status = 'CONFIRMED'),
          'CHECKED_IN', count(*) FILTER (WHERE status = 'CHECKED_IN'),
          'IN_CONSULTATION', count(*) FILTER (WHERE status = 'IN_CONSULTATION'),
          'COMPLETED', count(*) FILTER (WHERE status = 'COMPLETED'),
          'CANCELLED', count(*) FILTER (WHERE status = 'CANCELLED'),
          'NO_SHOW', count(*) FILTER (WHERE status = 'NO_SHOW')
        ),
        'completionRate', CASE WHEN count(*) = 0 THEN NULL
          ELSE round((count(*) FILTER (WHERE status = 'COMPLETED'))::numeric / count(*), 4) END,
        'noShowRate', CASE WHEN count(*) = 0 THEN NULL
          ELSE round((count(*) FILTER (WHERE status = 'NO_SHOW'))::numeric / count(*), 4) END
      )
      FROM public.appointments
      WHERE clinic_id = v_clinic
        AND scheduled_start >= p_from AND scheduled_start < p_to
    ),
    'queue', (
      SELECT jsonb_build_object(
        'total', count(*),
        'byStatus', jsonb_build_object(
          'WAITING', count(*) FILTER (WHERE status = 'WAITING'),
          'CALLED', count(*) FILTER (WHERE status = 'CALLED'),
          'IN_CONSULTATION', count(*) FILTER (WHERE status = 'IN_CONSULTATION'),
          'COMPLETED', count(*) FILTER (WHERE status = 'COMPLETED'),
          'SKIPPED', count(*) FILTER (WHERE status = 'SKIPPED'),
          'CANCELLED', count(*) FILTER (WHERE status = 'CANCELLED')
        ),
        'waitSeconds', (
          SELECT jsonb_build_object(
            'sampleSize', count(*),
            'median', round(percentile_cont(0.5) WITHIN GROUP (ORDER BY w)::numeric, 1),
            'p90', round(percentile_cont(0.9) WITHIN GROUP (ORDER BY w)::numeric, 1),
            'p95', round(percentile_cont(0.95) WITHIN GROUP (ORDER BY w)::numeric, 1)
          )
          FROM (
            SELECT GREATEST(0, EXTRACT(EPOCH FROM (called_at - waiting_since)))::double precision
              + carried_wait_seconds AS w
            FROM public.queue_entries
            WHERE clinic_id = v_clinic
              AND waiting_since >= p_from AND waiting_since < p_to
              AND called_at IS NOT NULL
          ) waits
        )
      )
      FROM public.queue_entries
      WHERE clinic_id = v_clinic
        AND waiting_since >= p_from AND waiting_since < p_to
    ),
    'consultations', (
      SELECT jsonb_build_object(
        'total', count(*),
        'completed', count(*) FILTER (WHERE status = 'COMPLETED'),
        'inProgress', count(*) FILTER (WHERE status = 'IN_PROGRESS'),
        'amended', count(*) FILTER (WHERE status = 'AMENDED'),
        'patientsSeen', count(DISTINCT patient_id)
      )
      FROM public.consultations
      WHERE clinic_id = v_clinic
        AND started_at >= p_from AND started_at < p_to
    ),
    'daily', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'date', d.date_key,
        'appointments', COALESCE(a.total, 0),
        'queueEntries', COALESCE(q.total, 0),
        'consultations', COALESCE(c.total, 0)
      ) ORDER BY d.date_key)
      FROM (
        SELECT to_char(day, 'YYYY-MM-DD') AS date_key
        FROM generate_series(
          (p_from AT TIME ZONE p_timezone)::date,
          ((p_to - interval '1 second') AT TIME ZONE p_timezone)::date,
          interval '1 day'
        ) AS day
      ) d
      LEFT JOIN (
        SELECT (scheduled_start AT TIME ZONE p_timezone)::date AS day, count(*) AS total
        FROM public.appointments
        WHERE clinic_id = v_clinic
          AND scheduled_start >= p_from AND scheduled_start < p_to
        GROUP BY 1
      ) a ON a.day = d.date_key::date
      LEFT JOIN (
        SELECT (waiting_since AT TIME ZONE p_timezone)::date AS day, count(*) AS total
        FROM public.queue_entries
        WHERE clinic_id = v_clinic
          AND waiting_since >= p_from AND waiting_since < p_to
        GROUP BY 1
      ) q ON q.day = d.date_key::date
      LEFT JOIN (
        SELECT (started_at AT TIME ZONE p_timezone)::date AS day, count(*) AS total
        FROM public.consultations
        WHERE clinic_id = v_clinic
          AND started_at >= p_from AND started_at < p_to
        GROUP BY 1
      ) c ON c.day = d.date_key::date
    ), '[]'::jsonb),
    'sampleSize', (
      (SELECT count(*) FROM public.appointments
        WHERE clinic_id = v_clinic AND scheduled_start >= p_from AND scheduled_start < p_to)
      + (SELECT count(*) FROM public.queue_entries
        WHERE clinic_id = v_clinic AND waiting_since >= p_from AND waiting_since < p_to)
      + (SELECT count(*) FROM public.consultations
        WHERE clinic_id = v_clinic AND started_at >= p_from AND started_at < p_to)
    )
  ) INTO v_result;

  RETURN v_result;
END;
$$;

CREATE OR REPLACE FUNCTION app.analytics_queue(
  p_from timestamptz,
  p_to timestamptz,
  p_timezone text
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_clinic uuid := app.analytics_guard();
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_from >= p_to OR p_timezone IS NULL THEN
    RAISE EXCEPTION 'invalid range' USING ERRCODE = '22023';
  END IF;

  RETURN (
    SELECT jsonb_build_object(
      'entries', jsonb_build_object(
        'total', count(*),
        'skipped', count(*) FILTER (WHERE status = 'SKIPPED'),
        'cancelled', count(*) FILTER (WHERE status = 'CANCELLED'),
        'reentries', count(*) FILTER (WHERE reentry_of_id IS NOT NULL),
        'byPriority', jsonb_build_object(
          'EMERGENCY', count(*) FILTER (WHERE priority = 'EMERGENCY'),
          'HIGH', count(*) FILTER (WHERE priority = 'HIGH'),
          'NORMAL', count(*) FILTER (WHERE priority = 'NORMAL')
        ),
        'byStatus', jsonb_build_object(
          'WAITING', count(*) FILTER (WHERE status = 'WAITING'),
          'CALLED', count(*) FILTER (WHERE status = 'CALLED'),
          'IN_CONSULTATION', count(*) FILTER (WHERE status = 'IN_CONSULTATION'),
          'COMPLETED', count(*) FILTER (WHERE status = 'COMPLETED'),
          'SKIPPED', count(*) FILTER (WHERE status = 'SKIPPED'),
          'CANCELLED', count(*) FILTER (WHERE status = 'CANCELLED')
        )
      ),
      'waitSeconds', (
        SELECT jsonb_build_object(
          'sampleSize', count(*),
          'median', round(percentile_cont(0.5) WITHIN GROUP (ORDER BY w)::numeric, 1),
          'p90', round(percentile_cont(0.9) WITHIN GROUP (ORDER BY w)::numeric, 1),
          'p95', round(percentile_cont(0.95) WITHIN GROUP (ORDER BY w)::numeric, 1)
        )
        FROM (
          SELECT GREATEST(0, EXTRACT(EPOCH FROM (called_at - waiting_since)))::double precision
            + carried_wait_seconds AS w
          FROM public.queue_entries
          WHERE clinic_id = v_clinic
            AND waiting_since >= p_from AND waiting_since < p_to
            AND called_at IS NOT NULL
        ) waits
      ),
      'byDay', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'date', to_char(day, 'YYYY-MM-DD'),
          'entries', entries,
          'called', called,
          'completed', completed,
          'skipped', skipped,
          'waitMedianSeconds', wait_median
        ) ORDER BY day)
        FROM (
          SELECT
            (waiting_since AT TIME ZONE p_timezone)::date AS day,
            count(*) AS entries,
            count(*) FILTER (WHERE called_at IS NOT NULL) AS called,
            count(*) FILTER (WHERE status = 'COMPLETED') AS completed,
            count(*) FILTER (WHERE status = 'SKIPPED') AS skipped,
            round(percentile_cont(0.5) WITHIN GROUP (
              ORDER BY CASE WHEN called_at IS NOT NULL THEN
                GREATEST(0, EXTRACT(EPOCH FROM (called_at - waiting_since)))::double precision
                + carried_wait_seconds END
            )::numeric, 1) AS wait_median
          FROM public.queue_entries
          WHERE clinic_id = v_clinic
            AND waiting_since >= p_from AND waiting_since < p_to
          GROUP BY 1
        ) days
      ), '[]'::jsonb),
      'byHour', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('hour', h.hour, 'entries', COALESCE(e.total, 0)) ORDER BY h.hour)
        FROM (
          SELECT
            generate_series(0, 23) AS hour
        ) h
        LEFT JOIN (
          SELECT
            EXTRACT(HOUR FROM (waiting_since AT TIME ZONE p_timezone))::int AS hour,
            count(*) AS total
          FROM public.queue_entries
          WHERE clinic_id = v_clinic
            AND waiting_since >= p_from AND waiting_since < p_to
          GROUP BY 1
        ) e ON e.hour = h.hour
      ), '[]'::jsonb),
      'sampleSize', count(*)
    )
    FROM public.queue_entries
    WHERE clinic_id = v_clinic
      AND waiting_since >= p_from AND waiting_since < p_to
  );
END;
$$;

CREATE OR REPLACE FUNCTION app.analytics_doctors(
  p_from timestamptz,
  p_to timestamptz
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_clinic uuid := app.analytics_guard();
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_from >= p_to THEN
    RAISE EXCEPTION 'invalid range' USING ERRCODE = '22023';
  END IF;

  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'doctorId', dp.id,
      'appointments', COALESCE(a.total, 0),
      'appointmentsCompleted', COALESCE(a.completed, 0),
      'appointmentsNoShow', COALESCE(a.no_show, 0),
      'appointmentsCancelled', COALESCE(a.cancelled, 0),
      'queueEntries', COALESCE(q.total, 0),
      'queueCompleted', COALESCE(q.completed, 0),
      'queueActive', COALESCE(q.active, 0),
      'consultations', COALESCE(c.total, 0),
      'allocations', COALESCE(al.total, 0),
      'allocationsAuto', COALESCE(al.auto, 0),
      'allocationsManual', COALESCE(al.manual, 0),
      'unreleasedAllocations', COALESCE(al.unreleased, 0)
    ) ORDER BY dp.id)
    FROM public.doctor_profiles dp
    LEFT JOIN (
      SELECT doctor_id, count(*) AS total,
        count(*) FILTER (WHERE status = 'COMPLETED') AS completed,
        count(*) FILTER (WHERE status = 'NO_SHOW') AS no_show,
        count(*) FILTER (WHERE status = 'CANCELLED') AS cancelled
      FROM public.appointments
      WHERE clinic_id = v_clinic
        AND scheduled_start >= p_from AND scheduled_start < p_to
      GROUP BY doctor_id
    ) a ON a.doctor_id = dp.id
    LEFT JOIN (
      SELECT assigned_doctor_id AS doctor_id, count(*) AS total,
        count(*) FILTER (WHERE status = 'COMPLETED') AS completed,
        count(*) FILTER (WHERE status IN ('WAITING', 'CALLED', 'IN_CONSULTATION')) AS active
      FROM public.queue_entries
      WHERE clinic_id = v_clinic
        AND waiting_since >= p_from AND waiting_since < p_to
        AND assigned_doctor_id IS NOT NULL
      GROUP BY assigned_doctor_id
    ) q ON q.doctor_id = dp.id
    LEFT JOIN (
      SELECT doctor_id, count(*) AS total
      FROM public.consultations
      WHERE clinic_id = v_clinic
        AND started_at >= p_from AND started_at < p_to
      GROUP BY doctor_id
    ) c ON c.doctor_id = dp.id
    LEFT JOIN (
      SELECT doctor_id, count(*) AS total,
        count(*) FILTER (WHERE method = 'AUTO') AS auto,
        count(*) FILTER (WHERE method = 'MANUAL') AS manual,
        count(*) FILTER (WHERE released_at IS NULL) AS unreleased
      FROM public.doctor_allocations
      WHERE clinic_id = v_clinic
        AND allocated_at >= p_from AND allocated_at < p_to
      GROUP BY doctor_id
    ) al ON al.doctor_id = dp.id
    WHERE dp.clinic_id = v_clinic
  ), '[]'::jsonb);
END;
$$;

CREATE OR REPLACE FUNCTION app.analytics_services(
  p_from timestamptz,
  p_to timestamptz
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_clinic uuid := app.analytics_guard();
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_from >= p_to THEN
    RAISE EXCEPTION 'invalid range' USING ERRCODE = '22023';
  END IF;

  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'serviceId', s.id,
      'name', s.name,
      'code', s.code,
      'departmentName', d.name,
      'defaultDurationMinutes', s.default_duration_minutes,
      'price', s.price,
      'isActive', s.is_active,
      'appointments', COALESCE(a.total, 0),
      'appointmentsCompleted', COALESCE(a.completed, 0),
      'queueEntries', COALESCE(q.total, 0),
      'queueCompleted', COALESCE(q.completed, 0),
      'completedVisits', COALESCE(a.completed, 0) + COALESCE(q.completed, 0)
    ) ORDER BY s.name, s.id)
    FROM public.services s
    LEFT JOIN public.departments d ON d.id = s.department_id AND d.clinic_id = s.clinic_id
    LEFT JOIN (
      SELECT service_id, count(*) AS total,
        count(*) FILTER (WHERE status = 'COMPLETED') AS completed
      FROM public.appointments
      WHERE clinic_id = v_clinic
        AND service_id IS NOT NULL
        AND scheduled_start >= p_from AND scheduled_start < p_to
      GROUP BY service_id
    ) a ON a.service_id = s.id
    LEFT JOIN (
      SELECT service_id, count(*) AS total,
        count(*) FILTER (WHERE status = 'COMPLETED') AS completed
      FROM public.queue_entries
      WHERE clinic_id = v_clinic
        AND service_id IS NOT NULL
        AND waiting_since >= p_from AND waiting_since < p_to
      GROUP BY service_id
    ) q ON q.service_id = s.id
    WHERE s.clinic_id = v_clinic
  ), '[]'::jsonb);
END;
$$;

CREATE OR REPLACE FUNCTION app.analytics_daily_series(
  p_from timestamptz,
  p_to timestamptz,
  p_timezone text
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_clinic uuid := app.analytics_guard();
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_from >= p_to OR p_timezone IS NULL THEN
    RAISE EXCEPTION 'invalid range' USING ERRCODE = '22023';
  END IF;

  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'date', d.date_key,
      'entries', COALESCE(q.entries, 0),
      'called', COALESCE(q.called, 0),
      'completed', COALESCE(q.completed, 0),
      'skipped', COALESCE(q.skipped, 0),
      'waitMedianSeconds', q.wait_median,
      'waitSampleSize', COALESCE(q.wait_sample, 0)
    ) ORDER BY d.date_key)
    FROM (
      SELECT to_char(day, 'YYYY-MM-DD') AS date_key
      FROM generate_series(
        (p_from AT TIME ZONE p_timezone)::date,
        ((p_to - interval '1 second') AT TIME ZONE p_timezone)::date,
        interval '1 day'
      ) AS day
    ) d
    LEFT JOIN (
      SELECT
        (waiting_since AT TIME ZONE p_timezone)::date AS day,
        count(*) AS entries,
        count(*) FILTER (WHERE called_at IS NOT NULL) AS called,
        count(*) FILTER (WHERE status = 'COMPLETED') AS completed,
        count(*) FILTER (WHERE status = 'SKIPPED') AS skipped,
        count(*) FILTER (WHERE called_at IS NOT NULL) AS wait_sample,
        round(percentile_cont(0.5) WITHIN GROUP (
          ORDER BY CASE WHEN called_at IS NOT NULL THEN
            GREATEST(0, EXTRACT(EPOCH FROM (called_at - waiting_since)))::double precision
            + carried_wait_seconds END
        )::numeric, 1) AS wait_median
      FROM public.queue_entries
      WHERE clinic_id = v_clinic
        AND waiting_since >= p_from AND waiting_since < p_to
      GROUP BY 1
    ) q ON q.day = d.date_key::date
  ), '[]'::jsonb);
END;
$$;

REVOKE ALL ON FUNCTION app.analytics_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.analytics_overview(timestamptz, timestamptz, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.analytics_queue(timestamptz, timestamptz, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.analytics_doctors(timestamptz, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.analytics_services(timestamptz, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.analytics_daily_series(timestamptz, timestamptz, text) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION app.analytics_guard() TO authenticated;
GRANT EXECUTE ON FUNCTION app.analytics_overview(timestamptz, timestamptz, text) TO authenticated;
GRANT EXECUTE ON FUNCTION app.analytics_queue(timestamptz, timestamptz, text) TO authenticated;
GRANT EXECUTE ON FUNCTION app.analytics_doctors(timestamptz, timestamptz) TO authenticated;
GRANT EXECUTE ON FUNCTION app.analytics_services(timestamptz, timestamptz) TO authenticated;
GRANT EXECUTE ON FUNCTION app.analytics_daily_series(timestamptz, timestamptz, text) TO authenticated;
