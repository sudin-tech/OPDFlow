import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { ArrowRight, Check, Menu, X } from 'lucide-react';
import { Logo } from '../components/ui/Logo.jsx';
import { Button } from '../components/ui/Button.jsx';
import { FlowRail } from '../components/ui/FlowRail.jsx';
import { useDocumentTitle } from '../lib/use-document-title.js';

const NAV_LINKS = [
  { href: '#how-it-works', label: 'How the day runs' },
  { href: '#capabilities', label: 'Capabilities' },
  { href: '#what-works', label: 'What works today' },
];

const OPD_DAY_STAGES = [
  { key: 'arrive', label: 'Arrive' },
  { key: 'check-in', label: 'Check in' },
  { key: 'wait', label: 'Wait' },
  { key: 'consult', label: 'Consult' },
  { key: 'complete', label: 'Complete' },
];

const DAY_STEPS = [
  {
    title: 'Arrive and check in',
    description: 'Reception registers the patient, links an appointment or walk-in, and issues the day token.',
  },
  {
    title: 'Queue with a fair order',
    description: 'Priority, arrival time, and waiting credit decide the order. Every position has an explanation.',
  },
  {
    title: 'Allocate the next doctor',
    description: 'Available doctors are matched by workload and eligibility, with a recorded reason for manual overrides.',
  },
  {
    title: 'Consult and record',
    description: 'Vitals, notes, diagnosis, prescriptions, and lab orders live in one consultation record.',
  },
  {
    title: 'Documents and lab steps',
    description: 'Uploads stay private behind short-lived links, and lab orders move through tracked statuses.',
  },
  {
    title: 'Read the day from real activity',
    description: 'Wait times, throughput, and doctor workload are computed from recorded visits, never sample numbers.',
  },
];

const CAPABILITY_ROWS = [
  [
    'Outpatient flow',
    'Registration, appointments, walk-in tokens, priority queue, doctor allocation, consultation, lab and documents.',
  ],
  ['Clinic records', 'One record per patient scoped to the clinic, with role-based access for every staff member.'],
  [
    'Multi-clinic operation',
    'Separate staff memberships per clinic and a platform console for onboarding and suspension.',
  ],
  [
    'Nepali clinic day',
    'Queue days, dates, and timestamps use the clinic timezone, with Asia/Kathmandu as the default.',
  ],
];

const CURRENT_COVERAGE = [
  'Invitation-only sign-in with clinic roles and permissions',
  'Clinic onboarding, staff directory, and clinic settings',
  'Patients, appointments, availability, and check-in',
  'Priority queue, doctor allocation, and the live queue board',
  'Consultations, prescriptions, and role-shaped clinical records',
  'Private documents with short-lived download and share links',
  'Lab orders through tracked statuses with report attachments',
  'Analytics and forecasts computed from recorded visits',
  'Public waiting-room display that never shows patient names',
];

function SiteNav() {
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [menuOpen]);

  return (
    <header className="sticky top-0 z-50 border-b border-border bg-surface">
      <div className="mx-auto flex w-full max-w-[1200px] items-center justify-between gap-3 px-4 py-2 sm:px-6">
        <Link
          to="/"
          aria-label="OPDFlow home"
          className="inline-flex min-h-11 shrink-0 items-center rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
        >
          <Logo />
        </Link>

        <nav aria-label="Primary" className="hidden lg:block">
          <ul className="flex items-center gap-1">
            {NAV_LINKS.map((item) => (
              <li key={item.href}>
                <a
                  href={item.href}
                  className="inline-flex min-h-11 items-center rounded-md px-3 text-body-sm font-medium text-text/80 transition-colors duration-150 hover:bg-surface-muted hover:text-text focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-brand-600"
                >
                  {item.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <div className="flex shrink-0 items-center gap-1.5">
          <Button asChild size="sm" className="min-h-11 px-4 md:min-h-10">
            <Link to="/login">Sign in</Link>
          </Button>
          <button
            type="button"
            aria-expanded={menuOpen}
            aria-controls="site-nav-menu"
            aria-label={menuOpen ? 'Close menu' : 'Open menu'}
            onClick={() => setMenuOpen((open) => !open)}
            className="inline-flex size-11 items-center justify-center rounded-md border border-border bg-surface text-text transition-colors duration-150 hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 lg:hidden"
          >
            {menuOpen ? <X aria-hidden="true" className="size-5" /> : <Menu aria-hidden="true" className="size-5" />}
          </button>
        </div>
      </div>

      {menuOpen ? (
        <nav id="site-nav-menu" aria-label="Homepage sections" className="border-t border-border px-4 pb-4 pt-2 sm:px-6 lg:hidden">
          <ul className="flex flex-col gap-1">
            {NAV_LINKS.map((item) => (
              <li key={item.href}>
                <a
                  href={item.href}
                  onClick={() => setMenuOpen(false)}
                  className="flex min-h-11 items-center rounded-md px-2 text-body-sm font-medium text-text/80 transition-colors duration-150 hover:bg-surface-muted hover:text-text focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-brand-600"
                >
                  {item.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      ) : null}
    </header>
  );
}

export function LandingPage() {
  useDocumentTitle('Outpatient workflow for Nepali clinics');

  return (
    <div className="min-h-dvh bg-bg text-text">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-[60] focus:rounded-md focus:bg-surface focus:px-4 focus:py-2 focus:text-label focus:font-semibold focus:text-brand-700 focus:outline-2 focus:outline-brand-600"
      >
        Skip to main content
      </a>

      <SiteNav />

      <main id="main-content">
        <section aria-labelledby="hero-heading" className="relative isolate overflow-hidden border-b border-border bg-bg">
          <img
            src="/clinic-team.jpeg"
            alt="Three clinicians in white coats standing together in a clinic."
            className="pointer-events-none absolute inset-0 -z-20 h-full w-full object-cover object-[center_20%]"
          />
          <div aria-hidden="true" className="absolute inset-0 -z-10 bg-bg/82" />
          <div className="relative mx-auto grid w-full max-w-[1200px] gap-8 px-4 pb-8 pt-8 sm:px-6 sm:pt-12 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)] lg:items-center lg:gap-14 lg:pb-16 lg:pt-16">
            <div className="min-w-0">
              <h1
                id="hero-heading"
                className="landing-stage font-display text-[36px] font-bold leading-[44px] tracking-[-0.03em] text-balance text-text sm:text-display-lg"
              >
                Run the outpatient day in order.
              </h1>
              <p className="landing-stage landing-stage-1 mt-4 max-w-[54ch] text-[17px] leading-[1.65] text-pretty text-text/80 sm:mt-6 sm:text-[19px]">
                OPDFlow brings check-in, queueing, doctor allocation, consultations, documents, and clinic analytics
                into one shared workflow for Nepali outpatient departments.
              </p>
              <div className="landing-stage landing-stage-2 mt-6 flex flex-wrap items-center gap-x-6 gap-y-2 sm:mt-8">
                <Button asChild size="lg" className="min-h-12 px-6 text-[15px]">
                  <Link to="/login">
                    Sign in to OPDFlow
                    <ArrowRight aria-hidden="true" className="size-4" />
                  </Link>
                </Button>
                <a
                  href="#how-it-works"
                  className="inline-flex min-h-11 items-center rounded-md px-1 text-[15px] font-semibold text-brand-700 underline decoration-brand-600/40 underline-offset-[6px] transition-colors duration-150 hover:text-brand-800 hover:decoration-brand-600"
                >
                  See how the day runs
                </a>
              </div>
              <p className="landing-stage landing-stage-3 mt-3 text-[13px] leading-5 text-text/75 sm:mt-5">
                Accounts are created by clinic invitation. There is no public sign-up.
              </p>
            </div>

            <div className="landing-stage landing-stage-3 min-w-0">
              <div className="rounded-xl border border-border bg-surface p-5 sm:p-6">
                <p className="text-label font-semibold text-text-muted">The OPD day</p>
                <div className="mt-5 grid grid-cols-[minmax(0,1fr)_auto] items-start gap-4 sm:gap-8">
                  <FlowRail
                    stages={OPD_DAY_STAGES}
                    orientation="vertical"
                    variant="diagram"
                    ariaLabel="Outpatient day stages: arrive, check in, wait, consult, complete"
                  />
                  <div className="border-l border-border pl-4 sm:pl-8">
                    <p className="text-label font-semibold text-text-muted">Token</p>
                    <p className="tabular mt-2 text-[56px] font-bold leading-none tracking-[-0.04em] text-text sm:text-[72px]">
                      014
                    </p>
                  </div>
                </div>
                <p className="mt-5 border-t border-border pt-4 text-[13px] leading-5 text-text-muted">
                  Illustration of the OPD day. Token 014 is a sample, not live clinic data.
                </p>
              </div>
            </div>
          </div>
        </section>

        <section id="how-it-works" aria-labelledby="how-it-works-heading" className="scroll-mt-24 bg-surface">
          <div className="mx-auto w-full max-w-[1200px] px-4 py-16 sm:px-6 lg:py-24">
            <div className="grid gap-8 lg:grid-cols-12 lg:gap-12">
              <div className="min-w-0 lg:col-span-4">
                <h2
                  id="how-it-works-heading"
                  className="font-display text-[clamp(1.875rem,3vw,2.5rem)] font-bold leading-[1.12] tracking-[-0.025em] text-balance text-text"
                >
                  How the day runs
                </h2>
                <p className="mt-4 max-w-[42ch] text-[16px] leading-[1.65] text-pretty text-text-muted">
                  Each step feeds the next. Reception sees the queue, doctors see their assigned patients, and the
                  clinic admin sees what actually happened.
                </p>
              </div>

              <ol className="grid min-w-0 gap-x-12 gap-y-10 md:grid-cols-2 lg:col-span-8">
                {DAY_STEPS.map((step, index) => (
                  <li key={step.title} className="min-w-0">
                    <span className="tabular block font-display text-[20px] font-bold leading-none text-text-muted">
                      {index + 1}
                    </span>
                    <h3 className="mt-3 text-[18px] font-semibold leading-7 text-text">{step.title}</h3>
                    <p className="mt-2 max-w-[44ch] text-[15px] leading-[1.65] text-pretty text-text-muted">
                      {step.description}
                    </p>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        </section>

        <section id="capabilities" aria-labelledby="capabilities-heading" className="scroll-mt-24">
          <div className="mx-auto grid w-full max-w-[1200px] gap-10 px-4 py-16 sm:px-6 lg:grid-cols-12 lg:gap-12 lg:py-24">
            <div className="min-w-0 lg:col-span-4">
              <h2
                id="capabilities-heading"
                className="font-display text-[clamp(1.875rem,3vw,2.5rem)] font-bold leading-[1.12] tracking-[-0.025em] text-balance text-text"
              >
                Built for how clinics actually work
              </h2>
              <p className="mt-4 max-w-[42ch] text-[16px] leading-[1.65] text-pretty text-text-muted">
                OPDFlow keeps the database as the source of truth and shows staff only what their role allows them to
                see.
              </p>
            </div>
            <dl className="grid min-w-0 gap-y-8 lg:col-span-8">
              {CAPABILITY_ROWS.map(([term, description]) => (
                <div key={term} className="grid gap-1.5 sm:grid-cols-[200px_minmax(0,1fr)] sm:gap-8">
                  <dt className="text-[16px] font-semibold leading-6 text-text">{term}</dt>
                  <dd className="max-w-[58ch] text-[15px] leading-[1.65] text-pretty text-text-muted">{description}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        <section id="what-works" aria-labelledby="current-build-heading" className="scroll-mt-24 bg-surface">
          <div className="mx-auto grid w-full max-w-[1200px] gap-10 px-4 py-16 sm:px-6 lg:grid-cols-12 lg:gap-12 lg:py-24">
            <div className="min-w-0 lg:col-span-5">
              <h2
                id="current-build-heading"
                className="font-display text-[clamp(1.875rem,3vw,2.5rem)] font-bold leading-[1.12] tracking-[-0.025em] text-balance text-text"
              >
                What works today
              </h2>
              <p className="mt-4 max-w-[46ch] text-[16px] leading-[1.65] text-pretty text-text-muted">
                OPDFlow is an academic project with commercial intent. The current build covers the outpatient day
                from sign-in through check-in, queueing, consultation, documents, lab workflow, and analytics.
              </p>
              <p className="mt-3 max-w-[46ch] text-[15px] leading-[1.65] text-pretty text-text-muted">
                Hosted delivery of the Supabase Realtime channels and cloud file storage is still being verified, so
                those surfaces keep a polling fallback rather than claiming live operation.
              </p>
            </div>
            <ul className="grid min-w-0 content-start gap-x-8 gap-y-5 lg:col-span-7">
              {CURRENT_COVERAGE.map((item) => (
                <li key={item} className="flex min-w-0 items-start gap-3">
                  <Check
                    aria-hidden="true"
                    className="mt-1 size-4 shrink-0 text-text-muted"
                    strokeWidth={2}
                  />
                  <span className="text-[15px] leading-[1.65] text-text">{item}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section aria-labelledby="start-heading">
          <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-8 px-4 py-16 sm:px-6 lg:flex-row lg:items-end lg:justify-between lg:gap-12 lg:py-24">
            <div className="min-w-0 max-w-[620px]">
              <h2
                id="start-heading"
                className="font-display text-[clamp(1.875rem,3vw,2.5rem)] font-bold leading-[1.12] tracking-[-0.025em] text-balance text-text"
              >
                Open the clinic you work in.
              </h2>
              <p className="mt-4 max-w-[48ch] text-[16px] leading-[1.65] text-pretty text-text-muted">
                Sign in with the email that received your clinic invitation. Your active clinic and role are resolved
                from your membership.
              </p>
            </div>
            <div className="shrink-0">
              <Button asChild size="lg" className="min-h-12 px-6 text-[15px]">
                <Link to="/login">
                  Open the sign-in page
                  <ArrowRight aria-hidden="true" className="size-4" />
                </Link>
              </Button>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-border bg-surface">
        <div className="mx-auto w-full max-w-[1200px] px-4 py-12 sm:px-6 lg:py-16">
          <div className="grid gap-10 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] lg:gap-16">
            <div className="min-w-0">
              <Logo />
              <p className="mt-4 max-w-[46ch] text-[15px] leading-[1.65] text-pretty text-text-muted">
                Outpatient workflow for Nepali clinics. Check-in, priority queueing, doctor allocation, consultations,
                documents, lab orders, and analytics in one shared record.
              </p>
              <p className="mt-3 max-w-[46ch] text-[13px] leading-5 text-pretty text-text-muted">
                Public pages never show patient data.
              </p>
            </div>

            <nav aria-label="Footer" className="grid min-w-0 grid-cols-2 gap-8 sm:gap-12">
              <div className="min-w-0">
                <h2 className="text-label font-semibold text-text">Explore</h2>
                <ul className="mt-3 flex flex-col gap-1">
                  {NAV_LINKS.map((item) => (
                    <li key={item.href}>
                      <a
                        href={item.href}
                        className="inline-flex min-h-11 items-center rounded-sm text-[15px] text-text-muted transition-colors duration-150 hover:text-text"
                      >
                        {item.label}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
              <div className="min-w-0">
                <h2 className="text-label font-semibold text-text">Access</h2>
                <ul className="mt-3 flex flex-col gap-1">
                  <li>
                    <Link
                      to="/login"
                      className="inline-flex min-h-11 items-center rounded-sm text-[15px] text-text-muted transition-colors duration-150 hover:text-text"
                    >
                      Staff sign in
                    </Link>
                  </li>
                  <li>
                    <Link
                      to="/accept-invitation"
                      className="inline-flex min-h-11 items-center rounded-sm text-[15px] text-text-muted transition-colors duration-150 hover:text-text"
                    >
                      Accept invitation
                    </Link>
                  </li>
                </ul>
              </div>
            </nav>
          </div>

          <div className="mt-10 flex flex-col gap-2 border-t border-border pt-6 text-[13px] leading-5 text-text-muted sm:flex-row sm:items-center sm:justify-between sm:gap-8">
            <p>© 2026 OPDFlow. Academic project with commercial intent.</p>
            <p>Built for outpatient departments in Nepal.</p>
          </div>
        </div>
      </footer>
    </div>
  );
}
