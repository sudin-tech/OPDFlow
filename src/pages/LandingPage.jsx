import { Link } from 'react-router';
import { ArrowRight, ClipboardList, DoorOpen, FileText, LineChart, ListOrdered, Stethoscope } from 'lucide-react';
import { BrandMark } from '../components/ui/BrandMark.jsx';
import { Button } from '../components/ui/Button.jsx';
import { FlowRail } from '../components/ui/FlowRail.jsx';
import { useDocumentTitle } from '../lib/use-document-title.js';

const OPD_DAY_STAGES = [
  { key: 'arrive', label: 'Arrive' },
  { key: 'check-in', label: 'Check in' },
  { key: 'wait', label: 'Wait' },
  { key: 'consult', label: 'Consult' },
  { key: 'complete', label: 'Complete' },
];

const DAY_STEPS = [
  {
    icon: DoorOpen,
    title: 'Arrive and check in',
    description: 'Reception registers the patient, links an appointment or walk-in, and issues the day token.',
  },
  {
    icon: ListOrdered,
    title: 'Queue with a fair order',
    description: 'Priority, arrival time, and waiting credit decide the order. Every position has an explanation.',
  },
  {
    icon: Stethoscope,
    title: 'Allocate the next doctor',
    description: 'Available doctors are matched by workload and eligibility, with a recorded reason for manual overrides.',
  },
  {
    icon: ClipboardList,
    title: 'Consult and record',
    description: 'Vitals, notes, diagnosis, prescriptions, and lab orders live in one consultation record.',
  },
  {
    icon: FileText,
    title: 'Documents and lab steps',
    description: 'Uploads stay private behind short-lived links, and lab orders move through tracked statuses.',
  },
  {
    icon: LineChart,
    title: 'Read the day from real activity',
    description: 'Wait times, throughput, and doctor workload are computed from recorded visits, never sample numbers.',
  },
];

const CAPABILITY_ROWS = [
  ['Outpatient flow', 'Registration, appointments, walk-in tokens, priority queue, doctor allocation, consultation, lab and documents.'],
  ['Clinic records', 'One record per patient scoped to the clinic, with role-based access for every staff member.'],
  ['Multi-clinic operation', 'Separate staff memberships per clinic and a platform console for onboarding and suspension.'],
  ['Nepali clinic day', 'Queue days, dates, and timestamps use the clinic timezone, with Asia/Kathmandu as the default.'],
];

export function LandingPage() {
  useDocumentTitle('Outpatient workflow for Nepali clinics');

  return (
    <div className="min-h-dvh bg-bg">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-surface focus:px-4 focus:py-2 focus:text-label focus:font-semibold focus:text-brand-700 focus:outline-2 focus:outline-brand-600"
      >
        Skip to main content
      </a>

      <header className="border-b border-border bg-surface">
        <div className="mx-auto flex h-16 w-full max-w-[1200px] items-center justify-between gap-4 px-4 sm:px-6">
          <Link to="/" aria-label="OPDFlow home" className="rounded-sm">
            <BrandMark />
          </Link>
          <nav aria-label="Primary">
            <ul className="flex items-center gap-2 sm:gap-4">
              <li className="hidden sm:block">
                <a
                  href="#how-it-works"
                  className="inline-flex min-h-11 items-center rounded-md px-3 text-body-sm font-medium text-text-muted hover:text-text"
                >
                  How the day runs
                </a>
              </li>
              <li>
                <Button asChild variant="secondary" size="sm">
                  <Link to="/login">Sign in</Link>
                </Button>
              </li>
            </ul>
          </nav>
        </div>
      </header>

      <main id="main-content">
        <section className="border-b border-border bg-surface">
          <div className="mx-auto grid w-full max-w-[1200px] gap-10 px-4 py-12 sm:px-6 sm:py-16 lg:grid-cols-12 lg:items-center lg:gap-12 lg:py-20">
            <div className="min-w-0 lg:col-span-7">
              <h1 className="font-display text-[40px] font-bold leading-[44px] tracking-tight text-text sm:text-display-lg">
                Run the outpatient day in order.
              </h1>
              <p className="mt-5 max-w-[600px] text-section font-normal text-text-muted">
                OPDFlow brings check-in, queueing, doctor allocation, consultations, documents, and clinic analytics
                into one shared workflow for Nepali outpatient departments.
              </p>
              <div className="mt-8 flex flex-wrap items-center gap-3">
                <Button asChild size="lg">
                  <Link to="/login">
                    Sign in to OPDFlow
                    <ArrowRight aria-hidden="true" className="size-4" />
                  </Link>
                </Button>
                <a
                  href="#how-it-works"
                  className="inline-flex min-h-11 items-center rounded-md px-3 text-body-sm font-semibold text-brand-700 underline underline-offset-4 hover:text-brand-600"
                >
                  See how the day runs
                </a>
              </div>
              <p className="mt-4 text-body-sm text-text-muted">
                Accounts are created by clinic invitation, so there is no public sign-up.
              </p>
            </div>

            <div className="min-w-0 lg:col-span-5">
              <div className="rounded-xl border border-border bg-surface-muted p-5 sm:p-8">
                <p className="text-label font-semibold text-text-muted">The OPD day</p>
                <FlowRail
                  stages={OPD_DAY_STAGES}
                  variant="diagram"
                  ariaLabel="Outpatient day stages: arrive, check in, wait, consult, complete"
                  className="mt-8"
                />
                <p className="mt-8 border-t border-border pt-4 text-body-sm text-text-muted">
                  One patient journey, from arrival to a completed consultation. Every stage is recorded in the
                  patient record and reflected in the queue.
                </p>
              </div>
            </div>
          </div>
        </section>

        <section id="how-it-works" aria-labelledby="how-it-works-heading" className="scroll-mt-4">
          <div className="mx-auto w-full max-w-[1200px] px-4 py-14 sm:px-6 lg:py-20">
            <div className="max-w-[680px]">
              <h2 id="how-it-works-heading" className="text-title font-semibold text-text sm:text-[32px] sm:leading-10">
                How the day runs
              </h2>
              <p className="mt-3 text-body text-text-muted">
                Each step feeds the next. Reception sees the queue, doctors see their assigned patients, and the clinic
                admin sees what actually happened.
              </p>
            </div>

            <ol className="mt-10 grid gap-x-10 gap-y-8 border-t border-border pt-8 md:grid-cols-2">
              {DAY_STEPS.map((step, index) => {
                const Icon = step.icon;
                return (
                  <li key={step.title} className="flex min-w-0 gap-4">
                    <span className="tabular flex size-8 shrink-0 items-center justify-center rounded-full border border-border bg-surface text-label font-semibold text-brand-700">
                      {index + 1}
                    </span>
                    <div className="min-w-0">
                      <h3 className="flex items-center gap-2 text-section font-semibold text-text">
                        <Icon aria-hidden="true" className="size-5 shrink-0 text-brand-600" strokeWidth={1.75} />
                        {step.title}
                      </h3>
                      <p className="mt-1.5 max-w-[460px] text-body-sm text-text-muted">{step.description}</p>
                    </div>
                  </li>
                );
              })}
            </ol>
          </div>
        </section>

        <section aria-labelledby="capabilities-heading" className="border-t border-border bg-surface">
          <div className="mx-auto grid w-full max-w-[1200px] gap-10 px-4 py-14 sm:px-6 lg:grid-cols-12 lg:py-20">
            <div className="min-w-0 lg:col-span-4">
              <h2 id="capabilities-heading" className="text-title font-semibold text-text">
                Built for how clinics actually work
              </h2>
              <p className="mt-3 text-body-sm text-text-muted">
                OPDFlow keeps the database as the source of truth and shows staff only what their role allows them to
                see.
              </p>
            </div>
            <dl className="min-w-0 divide-y divide-border border-t border-border lg:col-span-8">
              {CAPABILITY_ROWS.map(([term, description]) => (
                <div key={term} className="grid gap-1 py-4 sm:grid-cols-[180px_minmax(0,1fr)] sm:gap-6">
                  <dt className="text-body-sm font-semibold text-text">{term}</dt>
                  <dd className="text-body-sm text-text-muted">{description}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        <section aria-labelledby="current-build-heading" className="border-t border-border">
          <div className="mx-auto w-full max-w-[1200px] px-4 py-12 sm:px-6 lg:py-16">
            <div className="max-w-[760px] rounded-xl border border-border bg-surface p-6 sm:p-8">
              <h2 id="current-build-heading" className="text-section font-semibold text-text">
                What is available today
              </h2>
              <p className="mt-2 text-body-sm text-text-muted">
                OPDFlow is an academic project with commercial intent. The current build covers the clinic shell and
                the public waiting-room display, which shows token numbers and room labels without patient names.
                Queue, appointment, and clinical modules are being built in following phases.
              </p>
              <div className="mt-5">
                <Button asChild variant="secondary" size="sm">
                  <Link to="/login">Sign in to open the clinic shell</Link>
                </Button>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-border bg-surface">
        <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-3 px-4 py-8 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <BrandMark showWordmark={false} />
          <p className="max-w-[640px] text-body-sm text-text-muted">
            OPDFlow is an academic project with commercial intent, built for outpatient departments in Nepal. No
            patient data is shown on this page.
          </p>
          <Link to="/login" className="text-body-sm font-semibold text-brand-700 underline underline-offset-4 hover:text-brand-600">
            Sign in
          </Link>
        </div>
      </footer>
    </div>
  );
}
