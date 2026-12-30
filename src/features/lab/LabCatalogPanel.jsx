// unmistakable-disable-file UNM-29: Field renders the Label htmlFor and clones id onto each child control.
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus } from 'lucide-react';
import { Badge } from '../../components/ui/Badge.jsx';
import { Button } from '../../components/ui/Button.jsx';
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
import { useToast } from '../../components/ui/Toast.jsx';
import { actionErrorMessage, toFieldErrors } from '../../lib/form-errors.js';
import { canManageLabCatalog } from '../../lib/roles.js';
import { createLabTest, fetchLabTests, updateLabTest } from './lab-api.js';

function TestForm({ clinicId, test, onClose }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const editing = Boolean(test?.id);
  const [name, setName] = useState(test?.name || '');
  const [code, setCode] = useState(test?.code || '');
  const [isActive, setIsActive] = useState(test?.isActive ?? true);
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState(null);

  function clearError(field) {
    setFieldErrors((current) => {
      if (!current[field]) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
  }

  const mutation = useMutation({
    mutationFn: (body) => (editing ? updateLabTest(test.id, body) : createLabTest(body)),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['lab-tests', clinicId] });
      toast({
        title: editing ? 'Lab test updated' : 'Lab test added',
        description: `${data?.test?.name || name} is available in the catalog.`,
        tone: 'success',
      });
      onClose();
    },
    onError: (error) => {
      setFieldErrors(toFieldErrors(error));
      setFormError(actionErrorMessage(error, 'The lab test could not be saved.'));
    },
  });

  function handleSubmit(event) {
    event.preventDefault();
    if (mutation.isPending) return;
    setFormError(null);
    const errors = {};
    const trimmedName = name.trim();
    const trimmedCode = code.trim();
    if (!trimmedName) errors.name = 'Enter a test name.';
    else if (trimmedName.length > 160) errors.name = 'Use at most 160 characters.';
    if (!trimmedCode) errors.code = 'Enter a test code.';
    else if (!/^[A-Za-z0-9_-]+$/.test(trimmedCode)) {
      errors.code = 'Use letters, digits, hyphens or underscores only.';
    } else if (trimmedCode.length > 32) {
      errors.code = 'Use at most 32 characters.';
    }
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      setFormError('Check the highlighted lab test fields and try again.');
      return;
    }
    mutation.mutate({ name: trimmedName, code: trimmedCode, isActive });
  }

  const busy = mutation.isPending;

  return (
    <form className="mt-4 flex flex-col gap-4" onSubmit={handleSubmit} noValidate>
      {formError ? (
        <div
          role="alert"
          className="rounded-md border border-danger bg-danger-tint px-3 py-2 text-body-sm text-danger-strong"
        >
          {formError}
        </div>
      ) : null}
      <Field id="lab-test-name" label="Test name" required error={fieldErrors.name}>
        <Input
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            clearError('name');
          }}
          maxLength={160}
          placeholder="e.g. Complete Blood Count"
          disabled={busy}
        />
      </Field>
      <Field
        id="lab-test-code"
        label="Code"
        required
        helper="Letters, digits, hyphens, or underscores. Saved uppercase."
        error={fieldErrors.code}
      >
        <Input
          value={code}
          onChange={(event) => {
            setCode(event.target.value);
            clearError('code');
          }}
          maxLength={32}
          placeholder="e.g. CBC"
          disabled={busy}
        />
      </Field>
      <label className="flex min-h-11 cursor-pointer items-center gap-2 self-start rounded-sm text-body-sm text-text md:min-h-9">
        <input
          type="checkbox"
          className="size-4 accent-brand-700"
          checked={isActive}
          onChange={(event) => setIsActive(event.target.checked)}
          disabled={busy}
        />
        Active in the order catalog
      </label>
      <DialogFooter>
        <Button variant="secondary" onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        <Button type="submit" loading={busy}>
          {editing ? 'Save lab test' : 'Add lab test'}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function LabCatalogPanel({ clinicId, role }) {
  const canManage = canManageLabCatalog(role);
  const [dialog, setDialog] = useState(null);

  const testsQuery = useQuery({
    queryKey: ['lab-tests', clinicId, canManage ? 'all' : 'active'],
    queryFn: () => fetchLabTests({ includeInactive: canManage }),
  });

  const tests = testsQuery.data?.tests || [];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-prose text-body-sm text-text-muted">
          {canManage
            ? 'Maintain the tests doctors can order. Inactive tests stay on historical orders but cannot be newly ordered.'
            : 'Active tests doctors can order. Clinic admins and lab technicians maintain this catalog.'}
        </p>
        {canManage ? (
          <Button onClick={() => setDialog({ mode: 'create', test: null })}>
            <Plus aria-hidden="true" className="size-4" />
            New lab test
          </Button>
        ) : null}
      </div>

      {testsQuery.isPending ? (
        <div role="status" aria-live="polite" className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-5">
          <span className="sr-only">Loading lab catalog</span>
          <SkeletonText lines={3} />
          <SkeletonText lines={3} />
        </div>
      ) : testsQuery.isError ? (
        <ErrorState
          title="Could not load the lab catalog"
          description={actionErrorMessage(testsQuery.error, 'The lab catalog could not be loaded.')}
          requestId={testsQuery.error?.requestId}
          onRetry={() => testsQuery.refetch()}
          retrying={testsQuery.isFetching}
        />
      ) : tests.length === 0 ? (
        <EmptyState
          title="No lab tests in the catalog"
          description={
            canManage
              ? 'Add tests to the catalog so doctors can order them by name.'
              : 'No active lab tests are configured in this clinic yet.'
          }
        />
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border bg-surface">
          {tests.map((test) => (
            <li key={test.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="break-words text-body-sm font-semibold text-text">{test.name}</p>
                  <Badge tone={test.isActive ? 'success' : 'neutral'}>
                    {test.isActive ? 'Active' : 'Inactive'}
                  </Badge>
                </div>
                <p className="tabular mt-0.5 text-label text-text-muted">Code {test.code}</p>
              </div>
              {canManage ? (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setDialog({ mode: 'edit', test })}
                  aria-label={`Edit lab test ${test.name}`}
                >
                  <Pencil aria-hidden="true" className="size-4" />
                  Edit
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      <Dialog
        open={Boolean(dialog)}
        onOpenChange={(open) => {
          if (!open) setDialog(null);
        }}
      >
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>{dialog?.mode === 'edit' ? 'Edit lab test' : 'New lab test'}</DialogTitle>
            <DialogDescription>
              Catalog tests are snapshotted onto orders when requested, so renaming a test does not change old orders.
            </DialogDescription>
          </DialogHeader>
          {dialog ? (
            <TestForm
              key={dialog.test?.id || 'new'}
              clinicId={clinicId}
              test={dialog.test}
              onClose={() => setDialog(null)}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
