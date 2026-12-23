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
import { SkeletonText } from '../../components/ui/Skeleton.jsx';
import { Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRow } from '../../components/ui/Table.jsx';
import { Textarea } from '../../components/ui/Textarea.jsx';
import { useToast } from '../../components/ui/Toast.jsx';
import { actionErrorMessage, toFieldErrors } from '../../lib/form-errors.js';
import {
  createClinicDepartment,
  deactivateClinicDepartment,
  fetchClinicDepartments,
  updateClinicDepartment,
} from './clinic-api.js';

const EMPTY_FORM = { name: '', code: '', description: '' };

export function SettingsDepartments({ clinicId }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const departmentsKey = ['clinic', clinicId, 'departments'];
  const [form, setForm] = useState(EMPTY_FORM);
  const [formErrors, setFormErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const [editing, setEditing] = useState(null);
  const [editForm, setEditForm] = useState({ name: '', description: '' });
  const [editErrors, setEditErrors] = useState({});
  const [editError, setEditError] = useState(null);

  const query = useQuery({ queryKey: departmentsKey, queryFn: fetchClinicDepartments });

  const createMutation = useMutation({
    mutationFn: (body) => createClinicDepartment(body),
    onSuccess: () => {
      setForm(EMPTY_FORM);
      setFormErrors({});
      setFormError(null);
      queryClient.invalidateQueries({ queryKey: departmentsKey });
      toast({ title: 'Department added', tone: 'success' });
    },
    onError: (error) => {
      setFormErrors(toFieldErrors(error));
      setFormError(actionErrorMessage(error, 'The department could not be added.'));
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, body }) => updateClinicDepartment(id, body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: departmentsKey });
    },
    onError: (error) => {
      setEditErrors(toFieldErrors(error));
      setEditError(actionErrorMessage(error, 'The department could not be updated.'));
    },
  });

  const toggleMutation = useMutation({
    mutationFn: ({ department, isActive }) =>
      isActive
        ? updateClinicDepartment(department.id, { isActive: true })
        : deactivateClinicDepartment(department.id),
    onSuccess: (_result, variables) => {
      queryClient.invalidateQueries({ queryKey: departmentsKey });
      toast({
        title: variables.isActive ? 'Department reactivated' : 'Department deactivated',
        tone: 'success',
      });
    },
    onError: (error) => {
      toast({
        title: 'Department update failed',
        description: actionErrorMessage(error),
        tone: 'danger',
      });
    },
  });

  function handleCreate(event) {
    event.preventDefault();
    setFormErrors({});
    setFormError(null);
    createMutation.mutate({
      name: form.name.trim(),
      code: form.code.trim().toUpperCase(),
      description: form.description.trim() || null,
    });
  }

  function openEdit(department) {
    setEditing(department);
    setEditForm({ name: department.name, description: department.description || '' });
    setEditErrors({});
    setEditError(null);
  }

  function handleEditSubmit(event) {
    event.preventDefault();
    setEditErrors({});
    setEditError(null);
    updateMutation.mutate(
      {
        id: editing.id,
        body: { name: editForm.name.trim(), description: editForm.description.trim() || null },
      },
      { onSuccess: () => setEditing(null) },
    );
  }

  const departments = query.data?.departments || [];

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader>
          <div>
            <CardTitle>Add a department</CardTitle>
            <p className="mt-1 text-body-sm text-text-muted">
              Departments group services such as general medicine, paediatrics, or laboratory.
            </p>
          </div>
        </CardHeader>
        <CardContent>
          {formError ? (
            <div role="alert" className="mb-4 rounded-md border border-danger bg-danger-tint px-3 py-2 text-body-sm text-danger-strong">
              {formError}
            </div>
          ) : null}
          <form className="grid gap-4 sm:grid-cols-2" onSubmit={handleCreate} noValidate>
            <Field id="department-name" label="Department name" required error={formErrors.name}>
              <Input
                value={form.name}
                onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))}
                disabled={createMutation.isPending}
                placeholder="General medicine"
              />
            </Field>
            <Field id="department-code" label="Code" required error={formErrors.code} helper="Short uppercase code used in reports.">
              <Input
                value={form.code}
                onChange={(event) => setForm((current) => ({ ...current, code: event.target.value }))}
                disabled={createMutation.isPending}
                placeholder="GENMED"
              />
            </Field>
            <Field id="department-description" label="Description" error={formErrors.description} className="sm:col-span-2">
              <Textarea
                rows={2}
                value={form.description}
                onChange={(event) => setForm((current) => ({ ...current, description: event.target.value }))}
                disabled={createMutation.isPending}
              />
            </Field>
            <div className="sm:col-span-2">
              <Button type="submit" loading={createMutation.isPending}>
                <Plus aria-hidden="true" className="size-4" />
                {createMutation.isPending ? 'Adding…' : 'Add department'}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Departments</CardTitle>
          <span className="tabular text-label text-text-muted">{departments.length} total</span>
        </CardHeader>
        <CardContent className="p-0">
          {query.isPending ? (
            <div className="p-5" role="status" aria-live="polite">
              <span className="sr-only">Loading departments</span>
              <SkeletonText lines={4} />
            </div>
          ) : query.isError ? (
            <div className="p-5">
              <ErrorState
                title="Could not load departments"
                description={actionErrorMessage(query.error)}
                onRetry={() => query.refetch()}
                retrying={query.isFetching}
              />
            </div>
          ) : departments.length === 0 ? (
            <div className="p-5">
              <EmptyState
                title="No departments yet"
                description="Add the first department above. Departments appear in clinic services and staff filters once created."
              />
            </div>
          ) : (
            <>
              <div className="hidden md:block">
                <Table caption="Clinic departments">
                  <TableHead>
                    <TableRow>
                      <TableHeaderCell>Department</TableHeaderCell>
                      <TableHeaderCell>Code</TableHeaderCell>
                      <TableHeaderCell>Services</TableHeaderCell>
                      <TableHeaderCell>Status</TableHeaderCell>
                      <TableHeaderCell className="text-right">Actions</TableHeaderCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {departments.map((department) => (
                      <TableRow key={department.id}>
                        <TableCell>
                          <p className="font-semibold text-text">{department.name}</p>
                          {department.description ? (
                            <p className="mt-0.5 text-label text-text-muted">{department.description}</p>
                          ) : null}
                        </TableCell>
                        <TableCell className="tabular">{department.code}</TableCell>
                        <TableCell className="tabular">{department.serviceCount}</TableCell>
                        <TableCell>
                          <Badge tone={department.isActive ? 'success' : 'neutral'}>
                            {department.isActive ? 'Active' : 'Inactive'}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <div className="flex justify-end gap-2">
                            <Button variant="secondary" size="sm" onClick={() => openEdit(department)}>
                              <Pencil aria-hidden="true" className="size-4" />
                              Edit
                            </Button>
                            <Button
                              variant="secondary"
                              size="sm"
                              loading={toggleMutation.isPending && toggleMutation.variables?.department.id === department.id}
                              onClick={() =>
                                toggleMutation.mutate({ department, isActive: !department.isActive })
                              }
                            >
                              {department.isActive ? 'Deactivate' : 'Reactivate'}
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <ul className="divide-y divide-border md:hidden">
                {departments.map((department) => (
                  <li key={department.id} className="flex flex-col gap-3 px-4 py-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-semibold text-text">{department.name}</p>
                        <p className="tabular mt-0.5 text-label text-text-muted">
                          {department.code} · {department.serviceCount} services
                        </p>
                        {department.description ? (
                          <p className="mt-1 text-body-sm text-text-muted">{department.description}</p>
                        ) : null}
                      </div>
                      <Badge tone={department.isActive ? 'success' : 'neutral'}>
                        {department.isActive ? 'Active' : 'Inactive'}
                      </Badge>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button variant="secondary" size="sm" onClick={() => openEdit(department)}>
                        <Pencil aria-hidden="true" className="size-4" />
                        Edit
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        loading={toggleMutation.isPending && toggleMutation.variables?.department.id === department.id}
                        onClick={() => toggleMutation.mutate({ department, isActive: !department.isActive })}
                      >
                        {department.isActive ? 'Deactivate' : 'Reactivate'}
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
            <DialogTitle>Edit department</DialogTitle>
            <DialogDescription>Update the department name or description.</DialogDescription>
          </DialogHeader>
          {editError ? (
            <div role="alert" className="mt-4 rounded-md border border-danger bg-danger-tint px-3 py-2 text-body-sm text-danger-strong">
              {editError}
            </div>
          ) : null}
          <form className="mt-4 flex flex-col gap-4" onSubmit={handleEditSubmit} noValidate>
            <Field id="edit-department-name" label="Department name" required error={editErrors.name}>
              <Input
                value={editForm.name}
                onChange={(event) => setEditForm((current) => ({ ...current, name: event.target.value }))}
                disabled={updateMutation.isPending}
              />
            </Field>
            <Field id="edit-department-description" label="Description" error={editErrors.description}>
              <Textarea
                rows={2}
                value={editForm.description}
                onChange={(event) => setEditForm((current) => ({ ...current, description: event.target.value }))}
                disabled={updateMutation.isPending}
              />
            </Field>
            <DialogFooter>
              <Button variant="secondary" onClick={() => setEditing(null)} disabled={updateMutation.isPending}>
                Cancel
              </Button>
              <Button type="submit" loading={updateMutation.isPending}>
                {updateMutation.isPending ? 'Saving…' : 'Save changes'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
