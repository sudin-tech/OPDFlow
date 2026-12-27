-- Phase 6: queue engine, doctor allocation, and realtime client support.
--
-- Doctors may claim an unassigned queue entry for themselves (self-allocation)
-- through the API transaction guard, while the final row must still belong to
-- their own doctor profile. Admins, nurses, and receptionists keep full queue
-- update access as before. RX:
--   USING: doctor may see/lock rows that are unassigned or already theirs.
--   WITH CHECK: the resulting row must always be assigned to that doctor.

DROP POLICY IF EXISTS queue_entries_update_by_role ON queue_entries;
CREATE POLICY queue_entries_update_by_role ON queue_entries
  FOR UPDATE TO authenticated
  USING (
    clinic_id = app.jwt_clinic_id()
    AND (
      app.has_clinic_role('CLINIC_ADMIN', 'NURSE', 'RECEPTIONIST')
      OR (
        app.has_clinic_role('DOCTOR')
        AND (assigned_doctor_id IS NULL OR assigned_doctor_id = app.jwt_doctor_id())
      )
    )
  )
  WITH CHECK (
    clinic_id = app.jwt_clinic_id()
    AND (
      app.has_clinic_role('CLINIC_ADMIN', 'NURSE', 'RECEPTIONIST')
      OR (app.has_clinic_role('DOCTOR') AND assigned_doctor_id = app.jwt_doctor_id())
    )
  );

-- At most one unreleased allocation per queue entry. Reallocation releases the
-- previous row (released_at = now()) before inserting the new history row.
CREATE UNIQUE INDEX doctor_allocations_one_active_per_entry
  ON doctor_allocations (queue_entry_id)
  WHERE released_at IS NULL;

-- A manual allocation must always carry an override reason.
ALTER TABLE doctor_allocations
  ADD CONSTRAINT doctor_allocations_manual_reason
  CHECK (
    method <> 'MANUAL'
    OR (override_reason IS NOT NULL AND length(btrim(override_reason)) > 0)
  );

-- Optional department affinity for queue allocation eligibility. NULL means
-- the doctor is eligible for any department/service (general practice).
ALTER TABLE doctor_profiles
  ADD COLUMN department_id uuid REFERENCES departments(id) ON DELETE SET NULL;

CREATE INDEX doctor_profiles_clinic_department
  ON doctor_profiles (clinic_id, department_id);

-- Queue cancellation keeps the staff-entered reason, mirroring appointments.
ALTER TABLE queue_entries
  ADD COLUMN cancel_reason text;

ALTER TABLE queue_entries
  ADD CONSTRAINT queue_entries_cancel_reason_length
  CHECK (cancel_reason IS NULL OR char_length(cancel_reason) <= 500);
