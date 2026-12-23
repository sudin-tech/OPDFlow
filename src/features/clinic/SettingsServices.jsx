// unmistakable-disable-file UNM-29: Field renders the Label htmlFor and clones id onto each child input.
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus } from 'lucide-react';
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
import { formatMoney } from '../../lib/format.js';
import {
  createClinicService,
  fetchClinicDepartments,
  fetchClinicServices,
  updateClinicService,
} from './clinic-api.js';

const EMPTY_FORM = { name: '', code: '', departmentId: '', defaultDurationMinutes: '15', price: '' };

function pricePayload(value) {
  const trimmed = String(value || '').trim();
  return trimmed === '' ? null : trimmed;
}

export function SettingsServices({ clinicId, currency }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const servicesKey = ['clinic', clinicId, 'services'];
  const departmentsKey = ['clinic', clinicId, 'departments'];
  const [form, setForm] = useState(EMPTY_FORM);
  const [formErrors, setFormErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const [editing, setEditing] = useState(null);
  const [editForm, setEditForm] = useState(null);
  const [editErrors, setEditErrors] = useState({});
  const [editError, setEditError] = useState(null);

  const query = useQuery({ queryKey: servicesKey, queryFn: fetchClinicServices });
  const departmentsQuery = useQuery({ queryKey: departmentsKey, queryFn: fetchClinicDepartments });

  const createMutation = useMutation({
    mutationFn: (body) => createClinicService(body),
    onSuccess: () => {
      setForm(EMPTY_FORM);
      setFormErrors({});
      setFormError(null);
      queryClient.invalidateQueries({ queryKey: servicesKey });
      toast({ title: 'Service added', tone: 'success' });
    },
    onError: (error) => {
      setFormErrors(toFieldErrors(error));
      setFormError(actionErrorMessage(error, 'The service could not be added.'));
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, body }) => updateClinicService(id, body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: servicesKey });
      setEditing(null);
      toast({ title: 'Service updated', tone: 'success' });
    },
    onError: (error) => {
      setEditErrors(toFieldErrors(error));
      setEditError(actionErrorMessage(error, 'The service could not be updated.'));
    },
  });

  const services = query.data?.services || [];
  const departments = departmentsQuery.data?.departments || [];

  function handleCreate(event) {
    event.preventDefault();
    setFormErrors({});
    setFormError(null);
    createMutation.mutate({
      name: form.name.trim(),
      code: form.code.trim().toUpperCase(),
      departmentId: form.departmentId || null,
      defaultDurationMinutes: Number(form.defaultDurationMinutes),
      price: pricePayload(form.price),
    });
  }

  function openEdit(service) {
    setEditing(service);
    setEditForm({
      name: service.name,
      departmentId: service.departmentId || '',
      defaultDurationMinutes: String(service.defaultDurationMinutes),
      price: service.price ?? '',
      isActive: service.isActive,
    });
    setEditErrors({});
    setEditError(null);
  }

  function handleEditSubmit(event) {
    event.preventDefault();
    setEditErrors({});
    setEditError(null);
    updateMutation.mutate({
      id: editing.id,
      body: {
        name: editForm.name.trim(),
        departmentId: editForm.departmentId || null,
        defaultDurationMinutes: Number(editForm.defaultDurationMinutes),
        price: pricePayload(editForm.price),
        isActive: editForm.isActive,
      },
    });
  }

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader>
          <div>
            <CardTitle>Add a service</CardTitle>
            <p className="mt-1 text-body-sm text-text-muted">
              Services hold the default duration and optional price used when booking appointments.
            </p>
          </div>
        </CardHeader>
        <CardContent>
          {formError ? (
            <div role="alert" className="mb-4 rounded-md border border-danger bg-danger-tint px-3 py-2 text-body-sm text-danger-strong">
              {formError}
            </div>
          ) : null}
          <form className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" onSubmit={handleCreate} noValidate>
            <Field id="service-name" label="Service name" required error={formErrors.name}>
              <Input
                value={form.name}
                onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))}
                disabled={createMutation.isPending}
                placeholder="General consultation"
              />
            </Field>
            <Field id="service-code" label="Code" required error={formErrors.code}>
              <Input
                value={form.code}
                onChange={(event) => setForm((current) => ({ ...current, code: event.target.value }))}
                disabled={createMutation.isPending}
                placeholder="CONSULT"
              />
            </Field>
            <Field id="service-department" label="Department" error={formErrors.departmentId}>
              <NativeSelect
                value={form.departmentId}
                onChange={(event) => setForm((current) => ({ ...current, departmentId: event.target.value }))}
                disabled={createMutation.isPending}
              >
                <option value="">No department</option>
                {departments.map((department) => (
                  <option key={department.id} value={department.id}>
                    {department.name}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field id="service-duration" label="Default duration (minutes)" required error={formErrors.defaultDurationMinutes}>
              <Input
                type="number"
                min={5}
                max={240}
                step={5}
                value={form.defaultDurationMinutes}
                onChange={(event) =>
                  setForm((current) => ({ ...current, defaultDurationMinutes: event.target.value }))
                }
                disabled={createMutation.isPending}
              />
            </Field>
            <Field id="service-price" label={`Price (${currency || 'NPR'})`} error={formErrors.price} helper="Optional. Leave blank when the service has no fixed price.">
              <Input
                inputMode="decimal"
                value={form.price}
                onChange={(event) => setForm((current) => ({ ...current, price: event.target.value }))}
                disabled={createMutation.isPending}
                placeholder="500.00"
              />
            </Field>
            <div className="flex items-end">
              <Button type="submit" loading={createMutation.isPending}>
                <Plus aria-hidden="true" className="size-4" />
                {createMutation.isPending ? 'Adding…' : 'Add service'}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Services</CardTitle>
          <span className="tabular text-label text-text-muted">{services.length} total</span>
        </CardHeader>
        <CardContent className="p-0">
          {query.isPending ? (
            <div className="p-5" role="status" aria-live="polite">
              <span className="sr-only">Loading services</span>
              <SkeletonText lines={4} />
            </div>
          ) : query.isError ? (
            <div className="p-5">
              <ErrorState
                title="Could not load services"
                description={actionErrorMessage(query.error)}
                onRetry={() => query.refetch()}
                retrying={query.isFetching}
              />
            </div>
          ) : services.length === 0 ? (
            <div className="p-5">
              <EmptyState
                title="No services yet"
                description="Add a service above. Active services appear in clinic settings and, in later phases, appointment booking."
              />
            </div>
          ) : (
            <>
              <div className="hidden md:block">
                <Table caption="Clinic services">
                  <TableHead>
                    <TableRow>
                      <TableHeaderCell>Service</TableHeaderCell>
                      <TableHeaderCell>Code</TableHeaderCell>
                      <TableHeaderCell>Department</TableHeaderCell>
                      <TableHeaderCell>Duration</TableHeaderCell>
                      <TableHeaderCell>Price</TableHeaderCell>
                      <TableHeaderCell>Status</TableHeaderCell>
                      <TableHeaderCell className="text-right">Actions</TableHeaderCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {services.map((service) => (
                      <TableRow key={service.id}>
                        <TableCell className="font-semibold text-text">{service.name}</TableCell>
                        <TableCell className="tabular">{service.code}</TableCell>
                        <TableCell>{service.department?.name || 'Not set'}</TableCell>
                        <TableCell className="tabular">{service.defaultDurationMinutes} min</TableCell>
                        <TableCell className="tabular">
                          {formatMoney(service.price, currency || 'NPR')}
                        </TableCell>
                        <TableCell>
                          <Badge tone={service.isActive ? 'success' : 'neutral'}>
                            {service.isActive ? 'Active' : 'Inactive'}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <div className="flex justify-end">
                            <Button variant="secondary" size="sm" onClick={() => openEdit(service)}>
                              <Pencil aria-hidden="true" className="size-4" />
                              Edit
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <ul className="divide-y divide-border md:hidden">
                {services.map((service) => (
                  <li key={service.id} className="flex flex-col gap-2 px-4 py-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-semibold text-text">{service.name}</p>
                        <p className="tabular mt-0.5 text-label text-text-muted">
                          {service.code} · {service.department?.name || 'No department'}
                        </p>
                      </div>
                      <Badge tone={service.isActive ? 'success' : 'neutral'}>
                        {service.isActive ? 'Active' : 'Inactive'}
                      </Badge>
                    </div>
                    <p className="tabular text-body-sm text-text-muted">
                      {service.defaultDurationMinutes} min · {formatMoney(service.price, currency || 'NPR')}
                    </p>
                    <div>
                      <Button variant="secondary" size="sm" onClick={() => openEdit(service)}>
                        <Pencil aria-hidden="true" className="size-4" />
                        Edit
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
            <DialogTitle>Edit service</DialogTitle>
            <DialogDescription>Update service details, price, or availability for booking.</DialogDescription>
          </DialogHeader>
          {editError ? (
            <div role="alert" className="mt-4 rounded-md border border-danger bg-danger-tint px-3 py-2 text-body-sm text-danger-strong">
              {editError}
            </div>
          ) : null}
          {editForm ? (
            <form className="mt-4 flex flex-col gap-4" onSubmit={handleEditSubmit} noValidate>
              <Field id="edit-service-name" label="Service name" required error={editErrors.name}>
                <Input
                  value={editForm.name}
                  onChange={(event) => setEditForm((current) => ({ ...current, name: event.target.value }))}
                  disabled={updateMutation.isPending}
                />
              </Field>
              <Field id="edit-service-department" label="Department" error={editErrors.departmentId}>
                <NativeSelect
                  value={editForm.departmentId}
                  onChange={(event) =>
                    setEditForm((current) => ({ ...current, departmentId: event.target.value }))
                  }
                  disabled={updateMutation.isPending}
                >
                  <option value="">No department</option>
                  {departments.map((department) => (
                    <option key={department.id} value={department.id}>
                      {department.name}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field id="edit-service-duration" label="Default duration (minutes)" required error={editErrors.defaultDurationMinutes}>
                  <Input
                    type="number"
                    min={5}
                    max={240}
                    step={5}
                    value={editForm.defaultDurationMinutes}
                    onChange={(event) =>
                      setEditForm((current) => ({
                        ...current,
                        defaultDurationMinutes: event.target.value,
                      }))
                    }
                    disabled={updateMutation.isPending}
                  />
                </Field>
                <Field id="edit-service-price" label={`Price (${currency || 'NPR'})`} error={editErrors.price}>
                  <Input
                    inputMode="decimal"
                    value={editForm.price}
                    onChange={(event) =>
                      setEditForm((current) => ({ ...current, price: event.target.value }))
                    }
                    disabled={updateMutation.isPending}
                  />
                </Field>
              </div>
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
                Service is active and bookable
              </label>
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
    </div>
  );
}
