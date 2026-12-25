import { useDeferredValue, useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { Plus, Search, UserRound } from 'lucide-react';
import { Badge } from '../../components/ui/Badge.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/Card.jsx';
import { EmptyState } from '../../components/ui/EmptyState.jsx';
import { ErrorState } from '../../components/ui/ErrorState.jsx';
import { Input } from '../../components/ui/Input.jsx';
import { SkeletonText } from '../../components/ui/Skeleton.jsx';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from '../../components/ui/Table.jsx';
import { actionErrorMessage } from '../../lib/form-errors.js';
import { formatClinicDate } from '../../lib/format.js';
import { canManagePatients } from '../../lib/roles.js';
import { PatientFormDialog } from './PatientFormDialog.jsx';
import { fetchPatients } from './patients-api.js';
import { genderLabel } from './patient-utils.js';

const PAGE_SIZE = 20;

function PatientSummaryCards({ patients, timeZone }) {
  if (patients.length === 0) return null;
  return (
    <>
      <Card className="md:hidden">
        <ul className="divide-y divide-border">
          {patients.map((patient) => (
            <li key={patient.id} className="flex flex-col gap-2 px-4 py-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <Link
                    to={`/app/patients/${patient.id}`}
                    className="inline-flex min-h-11 items-center break-words text-body-sm font-semibold text-brand-700 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 md:min-h-0"
                  >
                    {patient.fullName}
                  </Link>
                  <p className="tabular text-label text-text-muted">{patient.patientCode}</p>
                </div>
                <Badge tone="neutral">{genderLabel(patient.gender)}</Badge>
              </div>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-label">
                <div>
                  <dt className="font-semibold text-text-muted">Phone</dt>
                  <dd className="tabular mt-0.5 text-body-sm text-text">{patient.phone}</dd>
                </div>
                <div>
                  <dt className="font-semibold text-text-muted">Date of birth</dt>
                  <dd className="tabular mt-0.5 text-body-sm text-text">
                    {patient.dateOfBirth
                      ? formatClinicDate(new Date(`${patient.dateOfBirth}T00:00:00.000Z`), 'UTC')
                      : 'Not recorded'}
                  </dd>
                </div>
              </dl>
              <Button asChild variant="secondary" size="sm" className="self-start">
                <Link
                  to={`/app/patients/${patient.id}`}
                  aria-label={`Open patient record for ${patient.fullName}`}
                >
                  Open record
                </Link>
              </Button>
            </li>
          ))}
        </ul>
      </Card>

      <div className="hidden md:block">
        <Table caption="Registered patients">
          <TableHead>
            <TableRow>
              <TableHeaderCell>Patient</TableHeaderCell>
              <TableHeaderCell>Phone</TableHeaderCell>
              <TableHeaderCell>Date of birth</TableHeaderCell>
              <TableHeaderCell>Gender</TableHeaderCell>
              <TableHeaderCell>Registered</TableHeaderCell>
              <TableHeaderCell className="text-right">Actions</TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {patients.map((patient) => (
              <TableRow key={patient.id}>
                <TableCell>
                  <Link
                    to={`/app/patients/${patient.id}`}
                    className="font-semibold text-brand-700 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
                  >
                    {patient.fullName}
                  </Link>
                  <p className="tabular mt-0.5 text-label text-text-muted">{patient.patientCode}</p>
                </TableCell>
                <TableCell className="tabular whitespace-nowrap">{patient.phone}</TableCell>
                <TableCell className="tabular whitespace-nowrap">
                  {patient.dateOfBirth
                    ? formatClinicDate(new Date(`${patient.dateOfBirth}T00:00:00.000Z`), 'UTC')
                    : 'Not recorded'}
                </TableCell>
                <TableCell>{genderLabel(patient.gender)}</TableCell>
                <TableCell className="tabular whitespace-nowrap">
                  {formatClinicDate(new Date(patient.createdAt), timeZone)}
                </TableCell>
                <TableCell>
                  <div className="flex justify-end">
                    <Button asChild variant="secondary" size="sm">
                      <Link
                        to={`/app/patients/${patient.id}`}
                        aria-label={`Open patient record for ${patient.fullName}`}
                      >
                        Open record
                      </Link>
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </>
  );
}

export function PatientsDirectory({ clinicId, timeZone, role, todayKey }) {
  const [search, setSearch] = useState('');
  const [registerOpen, setRegisterOpen] = useState(false);
  const deferredQuery = useDeferredValue(search.trim());
  const canRegister = canManagePatients(role);
  const searchSettling = deferredQuery !== search.trim();

  const query = useInfiniteQuery({
    queryKey: ['patients', clinicId, 'list', deferredQuery],
    queryFn: ({ pageParam }) =>
      fetchPatients({
        query: deferredQuery || undefined,
        cursor: pageParam || undefined,
        limit: PAGE_SIZE,
      }),
    initialPageParam: undefined,
    getNextPageParam: (lastPage) => lastPage?.pageInfo?.nextCursor || undefined,
  });

  const patients = query.data?.pages.flatMap((page) => page.patients) || [];

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader>
          <CardTitle>Patient directory</CardTitle>
          <span className="tabular text-label text-text-muted">
            {query.data ? `${patients.length} shown` : 'Search or browse'}
          </span>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="w-full sm:max-w-md">
              <label
                htmlFor="patient-directory-search"
                className="text-label font-semibold text-text-muted"
              >
                Search patients
              </label>
              <div className="relative mt-1.5">
                <Search
                  aria-hidden="true"
                  className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-text-muted"
                  strokeWidth={1.75}
                />
                <Input
                  id="patient-directory-search"
                  type="search"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Name, phone number, or patient code"
                  className="pl-9"
                  maxLength={120}
                  autoComplete="off"
                  aria-describedby="patient-directory-search-help"
                />
              </div>
              <p id="patient-directory-search-help" className="mt-1.5 text-label text-text-muted">
                Results update as you type and match patient name, phone number, or patient code.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
              {search ? (
                <Button variant="secondary" onClick={() => setSearch('')}>
                  Clear search
                </Button>
              ) : null}
              {canRegister ? (
                <Button onClick={() => setRegisterOpen(true)}>
                  <Plus aria-hidden="true" className="size-4" />
                  Register patient
                </Button>
              ) : null}
            </div>
          </div>

          {searchSettling || (query.isFetching && !query.isPending) ? (
            <p role="status" aria-live="polite" className="text-label text-text-muted">
              {searchSettling ? 'Preparing search…' : 'Refreshing patient list…'}
            </p>
          ) : null}
        </CardContent>
      </Card>

      {query.isPending ? (
        <div role="status" aria-live="polite" className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-5">
          <span className="sr-only">Loading patients</span>
          <SkeletonText lines={5} />
          <SkeletonText lines={4} />
          <SkeletonText lines={4} />
        </div>
      ) : query.isError ? (
        <ErrorState
          title="Could not load patients"
          description={actionErrorMessage(query.error, 'The patient directory could not be loaded.')}
          requestId={query.error?.requestId}
          onRetry={() => query.refetch()}
          retrying={query.isFetching}
        />
      ) : patients.length === 0 ? (
        <EmptyState
          title={
            deferredQuery
              ? `No patients match "${deferredQuery}"`
              : 'No patients registered yet'
          }
          description={
            deferredQuery
              ? 'Search matches patient names, phone numbers, and patient codes in this clinic. Check the spelling or clear the search to browse everyone.'
              : 'Registered patients appear here with their patient code, phone number, and date of birth. Register the first patient to start booking appointments.'
          }
          action={
            deferredQuery ? (
              <Button variant="secondary" onClick={() => setSearch('')}>
                Clear search
              </Button>
            ) : canRegister ? (
              <Button onClick={() => setRegisterOpen(true)}>
                <UserRound aria-hidden="true" className="size-4" />
                Register patient
              </Button>
            ) : null
          }
        />
      ) : (
        <div aria-busy={query.isFetching || undefined}>
          <PatientSummaryCards patients={patients} timeZone={timeZone} />
          {query.hasNextPage ? (
            <div className="mt-4 flex flex-col items-center gap-2">
              <Button
                variant="secondary"
                onClick={() => query.fetchNextPage()}
                loading={query.isFetchingNextPage}
                disabled={query.isFetchingNextPage || query.isFetching}
              >
                {query.isFetchingNextPage ? 'Loading more patients…' : 'Load more patients'}
              </Button>
              <p className="text-label text-text-muted">
                Showing {patients.length} patients so far. Load more to continue through the directory.
              </p>
            </div>
          ) : (
            <p className="mt-4 text-label text-text-muted">
              Showing all {patients.length} matching patients. Register a new patient if the record is missing.
            </p>
          )}
        </div>
      )}

      {canRegister ? (
        <PatientFormDialog
          open={registerOpen}
          onOpenChange={setRegisterOpen}
          clinicId={clinicId}
          role={role}
          patient={null}
          todayKey={todayKey}
        />
      ) : null}
    </div>
  );
}
