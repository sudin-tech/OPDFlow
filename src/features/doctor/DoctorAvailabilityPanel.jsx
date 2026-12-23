// unmistakable-disable-file UNM-29: Field renders the Label htmlFor and clones id onto each child input.
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { Badge } from '../../components/ui/Badge.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/Card.jsx';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../components/ui/Dialog.jsx';
import { EmptyState } from '../../components/ui/EmptyState.jsx';
import { ErrorState } from '../../components/ui/ErrorState.jsx';
import { Field } from '../../components/ui/Field.jsx';
import { Input } from '../../components/ui/Input.jsx';
import { NativeSelect } from '../../components/ui/NativeSelect.jsx';
import { SkeletonText } from '../../components/ui/Skeleton.jsx';
import { Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRow } from '../../components/ui/Table.jsx';
import { useToast } from '../../components/ui/Toast.jsx';
import { actionErrorMessage, toFieldErrors } from '../../lib/form-errors.js';
import { WEEKDAY_LABELS, weekdayLabel } from '../../lib/format.js';
import {
  createDoctorAvailability,
  deleteDoctorAvailability,
  fetchDoctorAvailability,
  updateDoctorAvailability,
} from './doctor-api.js';

const DEFAULT_ADD_FORM = {
  dayOfWeek: '1',
  startTime: '09:00',
  endTime: '13:00',
  slotMinutes: '15',
  isActive: true,
};

function validateTimes(startTime, endTime, slotMinutes, setErrors) {
  const errors = {};
  if (!startTime) errors.startTime = 'Choose a start time.';
  if (!endTime) errors.endTime = 'Choose an end time.';
  if (startTime && endTime && startTime >= endTime) {
    errors.endTime = 'End time must be after start time.';
  }
  const slot = Number(slotMinutes);
  if (!Number.isInteger(slot) || slot < 5 || slot > 240) {
    errors.slotMinutes = 'Use a whole number between 5 and 240 minutes.';
  }
  setErrors(errors);
  return Object.keys(errors).length === 0;
}

export function DoctorAvailabilityPanel({ clinicId, doctorId, role }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const availabilityKey = ['doctor', clinicId, 'availability', doctorId];
  const [addForm, setAddForm] = useState(DEFAULT_ADD_FORM);
  const [addErrors, setAddErrors] = useState({});
  const [addError, setAddError] = useState(null);
  const [editing, setEditing] = useState(null);
  const [editForm, setEditForm] = useState(null);
  const [editErrors, setEditErrors] = useState({});
  const [editError, setEditError] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const [deleteError, setDeleteError] = useState(null);

  const query = useQuery({
    queryKey: availabilityKey,
    queryFn: () => fetchDoctorAvailability(doctorId),
  });

  function invalidateRelated() {
    queryClient.invalidateQueries({ queryKey: availabilityKey });
    queryClient.invalidateQueries({ queryKey: ['clinic', clinicId, 'audit'] });
  }

  const createMutation = useMutation({
    mutationFn: (body) => createDoctorAvailability(body),
    onSuccess: () => {
      setAddForm(DEFAULT_ADD_FORM);
      setAddErrors({});
      setAddError(null);
      invalidateRelated();
      toast({ title: 'Availability block added', tone: 'success' });
    },
    onError: (error) => {
      setAddErrors(toFieldErrors(error));
      setAddError(actionErrorMessage(error, 'The availability block could not be added.'));
      if (error?.code === 'AVAILABILITY_OVERLAP') invalidateRelated();
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, body }) => updateDoctorAvailability(id, body),
    onSuccess: () => {
      setEditing(null);
      setEditForm(null);
      setEditErrors({});
      setEditError(null);
      invalidateRelated();
      toast({ title: 'Availability block updated', tone: 'success' });
    },
    onError: (error) => {
      setEditErrors(toFieldErrors(error));
      setEditError(actionErrorMessage(error, 'The availability block could not be updated.'));
      if (error?.code === 'VERSION_CONFLICT' || error?.code === 'AVAILABILITY_OVERLAP') {
        invalidateRelated();
      }
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id) => deleteDoctorAvailability(id),
    onSuccess: () => {
      setDeleting(null);
      setDeleteError(null);
      invalidateRelated();
      toast({ title: 'Availability block removed', tone: 'success' });
    },
    onError: (error) => {
      setDeleteError(actionErrorMessage(error, 'The availability block could not be removed.'));
      invalidateRelated();
    },
  });

  function handleAddSubmit(event) {
    event.preventDefault();
    setAddErrors({});
    setAddError(null);
    if (!validateTimes(addForm.startTime, addForm.endTime, addForm.slotMinutes, setAddErrors)) return;
    const body = {
      dayOfWeek: Number(addForm.dayOfWeek),
      startTime: addForm.startTime,
      endTime: addForm.endTime,
      slotMinutes: Number(addForm.slotMinutes),
      isActive: addForm.isActive,
    };
    if (role === 'CLINIC_ADMIN') body.doctorId = doctorId;
    createMutation.mutate(body);
  }

  function openEdit(block) {
    setEditing(block);
    setEditForm({
      dayOfWeek: String(block.dayOfWeek),
      startTime: block.startTime,
      endTime: block.endTime,
      slotMinutes: String(block.slotMinutes),
      isActive: block.isActive,
      version: block.version,
    });
    setEditErrors({});
    setEditError(null);
  }

  function handleEditSubmit(event) {
    event.preventDefault();
    if (!editing || !editForm) return;
    setEditErrors({});
    setEditError(null);
    if (!validateTimes(editForm.startTime, editForm.endTime, editForm.slotMinutes, setEditErrors)) return;
    updateMutation.mutate({
      id: editing.id,
      body: {
        dayOfWeek: Number(editForm.dayOfWeek),
        startTime: editForm.startTime,
        endTime: editForm.endTime,
        slotMinutes: Number(editForm.slotMinutes),
        isActive: editForm.isActive,
        expectedVersion: editing.version,
      },
    });
  }

  const blocks = query.data?.availability || [];

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader>
          <div>
            <CardTitle>Add an availability block</CardTitle>
            <p className="mt-1 text-body-sm text-text-muted">
              Weekly template for this doctor in the active clinic. Active blocks cannot overlap on the same day.
            </p>
          </div>
        </CardHeader>
        <CardContent>
          {addError ? (
            <div
              role="alert"
              className="mb-4 rounded-md border border-danger bg-danger-tint px-3 py-2 text-body-sm text-danger-strong"
            >
              {addError}
            </div>
          ) : null}
          <form className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5" onSubmit={handleAddSubmit} noValidate>
            <Field id="availability-day" label="Day" required error={addErrors.dayOfWeek}>
              <NativeSelect
                value={addForm.dayOfWeek}
                onChange={(event) => setAddForm((current) => ({ ...current, dayOfWeek: event.target.value }))}
                disabled={createMutation.isPending}
              >
                {WEEKDAY_LABELS.map((label, index) => (
                  <option key={label} value={index}>
                    {label}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field id="availability-start" label="Starts" required error={addErrors.startTime}>
              <Input
                type="time"
                value={addForm.startTime}
                onChange={(event) => setAddForm((current) => ({ ...current, startTime: event.target.value }))}
                disabled={createMutation.isPending}
              />
            </Field>
            <Field id="availability-end" label="Ends" required error={addErrors.endTime}>
              <Input
                type="time"
                value={addForm.endTime}
                onChange={(event) => setAddForm((current) => ({ ...current, endTime: event.target.value }))}
                disabled={createMutation.isPending}
              />
            </Field>
            <Field id="availability-slot" label="Slot minutes" required error={addErrors.slotMinutes}>
              <Input
                type="number"
                min={5}
                max={240}
                step={5}
                inputMode="numeric"
                value={addForm.slotMinutes}
                onChange={(event) =>
                  setAddForm((current) => ({ ...current, slotMinutes: event.target.value }))
                }
                disabled={createMutation.isPending}
              />
            </Field>
            <div className="flex flex-col justify-end gap-2">
              <label className="inline-flex min-h-11 items-center gap-2 text-body-sm text-text lg:min-h-10">
                <input
                  type="checkbox"
                  checked={addForm.isActive}
                  onChange={(event) =>
                    setAddForm((current) => ({ ...current, isActive: event.target.checked }))
                  }
                  disabled={createMutation.isPending}
                  className="size-4 rounded-sm border-border text-brand-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
                />
                Active
              </label>
              <Button type="submit" loading={createMutation.isPending}>
                <Plus aria-hidden="true" className="size-4" />
                {createMutation.isPending ? 'Adding…' : 'Add block'}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Weekly availability</CardTitle>
          <span className="tabular text-label text-text-muted">{blocks.length} blocks</span>
        </CardHeader>
        <CardContent className="p-0">
          {query.isPending ? (
            <div className="p-5" role="status" aria-live="polite">
              <span className="sr-only">Loading availability</span>
              <SkeletonText lines={4} />
            </div>
          ) : query.isError ? (
            <div className="p-5">
              <ErrorState
                title="Could not load availability"
                description={actionErrorMessage(query.error)}
                requestId={query.error?.requestId}
                onRetry={() => query.refetch()}
                retrying={query.isFetching}
              />
            </div>
          ) : blocks.length === 0 ? (
            <div className="p-5">
              <EmptyState
                title="No availability blocks yet"
                description="Add the first weekly block above. Availability blocks drive slot generation and queue allocation in later phases, and changes broadcast a safe realtime notice."
              />
            </div>
          ) : (
            <>
              <div className="hidden md:block">
                <Table caption="Doctor availability blocks">
                  <TableHead>
                    <TableRow>
                      <TableHeaderCell>Day</TableHeaderCell>
                      <TableHeaderCell>Time</TableHeaderCell>
                      <TableHeaderCell>Slot</TableHeaderCell>
                      <TableHeaderCell>Status</TableHeaderCell>
                      <TableHeaderCell>Version</TableHeaderCell>
                      <TableHeaderCell className="text-right">Actions</TableHeaderCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {blocks.map((block) => (
                      <TableRow key={block.id}>
                        <TableCell className="font-semibold text-text">{weekdayLabel(block.dayOfWeek)}</TableCell>
                        <TableCell className="tabular">
                          {block.startTime} to {block.endTime}
                        </TableCell>
                        <TableCell className="tabular">{block.slotMinutes} min</TableCell>
                        <TableCell>
                          <Badge tone={block.isActive ? 'success' : 'neutral'}>
                            {block.isActive ? 'Active' : 'Inactive'}
                          </Badge>
                        </TableCell>
                        <TableCell className="tabular">{block.version}</TableCell>
                        <TableCell>
                          <div className="flex justify-end gap-2">
                            <Button variant="secondary" size="sm" onClick={() => openEdit(block)}>
                              <Pencil aria-hidden="true" className="size-4" />
                              Edit
                            </Button>
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => {
                                setDeleteError(null);
                                setDeleting(block);
                              }}
                            >
                              <Trash2 aria-hidden="true" className="size-4" />
                              Delete
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <ul className="divide-y divide-border md:hidden">
                {blocks.map((block) => (
                  <li key={block.id} className="flex flex-col gap-2 px-4 py-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <p className="font-semibold text-text">{weekdayLabel(block.dayOfWeek)}</p>
                      <Badge tone={block.isActive ? 'success' : 'neutral'}>
                        {block.isActive ? 'Active' : 'Inactive'}
                      </Badge>
                    </div>
                    <p className="tabular text-body-sm text-text">
                      {block.startTime} to {block.endTime}, {block.slotMinutes} min slots
                    </p>
                    <p className="tabular text-label text-text-muted">Version {block.version}</p>
                    <div className="mt-1 flex flex-wrap gap-2">
                      <Button variant="secondary" size="sm" onClick={() => openEdit(block)}>
                        <Pencil aria-hidden="true" className="size-4" />
                        Edit
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          setDeleteError(null);
                          setDeleting(block);
                        }}
                      >
                        <Trash2 aria-hidden="true" className="size-4" />
                        Delete
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            </>
          )}
        </CardContent>
      </Card>

      <Dialog open={Boolean(editing)} onOpenChange={(open) => (!open ? setEditing(null) : null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit availability block</DialogTitle>
            <DialogDescription>
              Update the weekly template. The version check prevents overwriting a change made by someone else.
            </DialogDescription>
          </DialogHeader>
          {editError ? (
            <div
              role="alert"
              className="mt-4 rounded-md border border-danger bg-danger-tint px-3 py-2 text-body-sm text-danger-strong"
            >
              {editError}
            </div>
          ) : null}
          {editForm ? (
            <form className="mt-4 flex flex-col gap-4" onSubmit={handleEditSubmit} noValidate>
              <Field id="edit-availability-day" label="Day" required error={editErrors.dayOfWeek}>
                <NativeSelect
                  value={editForm.dayOfWeek}
                  onChange={(event) =>
                    setEditForm((current) => ({ ...current, dayOfWeek: event.target.value }))
                  }
                  disabled={updateMutation.isPending}
                >
                  {WEEKDAY_LABELS.map((label, index) => (
                    <option key={label} value={index}>
                      {label}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field id="edit-availability-start" label="Starts" required error={editErrors.startTime}>
                  <Input
                    type="time"
                    value={editForm.startTime}
                    onChange={(event) =>
                      setEditForm((current) => ({ ...current, startTime: event.target.value }))
                    }
                    disabled={updateMutation.isPending}
                  />
                </Field>
                <Field id="edit-availability-end" label="Ends" required error={editErrors.endTime}>
                  <Input
                    type="time"
                    value={editForm.endTime}
                    onChange={(event) =>
                      setEditForm((current) => ({ ...current, endTime: event.target.value }))
                    }
                    disabled={updateMutation.isPending}
                  />
                </Field>
              </div>
              <Field
                id="edit-availability-slot"
                label="Slot minutes"
                required
                error={editErrors.slotMinutes}
              >
                <Input
                  type="number"
                  min={5}
                  max={240}
                  step={5}
                  inputMode="numeric"
                  value={editForm.slotMinutes}
                  onChange={(event) =>
                    setEditForm((current) => ({ ...current, slotMinutes: event.target.value }))
                  }
                  disabled={updateMutation.isPending}
                />
              </Field>
              <label className="inline-flex min-h-11 items-center gap-2 text-body-sm text-text">
                <input
                  type="checkbox"
                  checked={editForm.isActive}
                  onChange={(event) =>
                    setEditForm((current) => ({ ...current, isActive: event.target.checked }))
                  }
                  disabled={updateMutation.isPending}
                  className="size-4 rounded-sm border-border text-brand-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
                />
                Block is active for scheduling
              </label>
              {editErrors.expectedVersion ? (
                <p role="alert" className="text-body-sm font-medium text-danger-strong">
                  {editErrors.expectedVersion}
                </p>
              ) : null}
              <DialogFooter>
                <Button variant="secondary" onClick={() => setEditing(null)} disabled={updateMutation.isPending}>
                  Cancel
                </Button>
                <Button type="submit" loading={updateMutation.isPending}>
                  {updateMutation.isPending ? 'Saving…' : 'Save changes'}
                </Button>
              </DialogFooter>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(deleting)} onOpenChange={(open) => (!open ? setDeleting(null) : null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete availability block</DialogTitle>
            <DialogDescription>
              {deleting
                ? `Remove ${weekdayLabel(deleting.dayOfWeek)} ${deleting.startTime}–${deleting.endTime}? A safe realtime notice will tell connected staff to refresh, and this block will no longer contribute slots.`
                : ''}
            </DialogDescription>
          </DialogHeader>
          {deleteError ? (
            <div
              role="alert"
              className="mt-4 rounded-md border border-danger bg-danger-tint px-3 py-2 text-body-sm text-danger-strong"
            >
              {deleteError}
            </div>
          ) : null}
          <DialogFooter>
            <Button variant="secondary" onClick={() => setDeleting(null)} disabled={deleteMutation.isPending}>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={deleteMutation.isPending}
              onClick={() => deleting && deleteMutation.mutate(deleting.id)}
            >
              {deleteMutation.isPending ? 'Deleting…' : 'Delete block'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
