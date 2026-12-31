import { useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  BarChart3,
  CalendarDays,
  ChevronDown,
  ClipboardList,
  ExternalLink,
  FlaskConical,
  LayoutDashboard,
  ListOrdered,
  LogOut,
  Menu,
  MonitorPlay,
  ScrollText,
  Settings,
  ShieldCheck,
  Stethoscope,
  UserRound,
  Users,
} from 'lucide-react';
import { Avatar } from '../../components/ui/Avatar.jsx';
import { Logo } from '../../components/ui/Logo.jsx';
import { Button } from '../../components/ui/Button.jsx';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../../components/ui/DropdownMenu.jsx';
import { Sheet, SheetContent } from '../../components/ui/Sheet.jsx';
import { ToastProvider, useToast } from '../../components/ui/Toast.jsx';
import { TooltipProvider } from '../../components/ui/Tooltip.jsx';
import { ClinicSwitcher } from '../../components/app/ClinicSwitcher.jsx';
import { OfflineBanner } from '../../components/app/OfflineBanner.jsx';
import { RequireSession } from '../../features/auth/RequireSession.jsx';
import { useMe } from '../../features/auth/use-me.js';
import { signOut } from '../../features/auth/auth-api.js';
import { SESSION_ACTIVE_KEY } from '../../features/auth/navigation.js';
import { cn } from '../../lib/cn.js';
import { formatClinicDate, formatClinicTime } from '../../lib/format.js';
import {
  canReadAnalytics,
  canReadAppointments,
  canReadClinicAudit,
  canReadClinical,
  canReadLab,
  canReadPatients,
  canReadQueue,
} from '../../lib/roles.js';
import { resetRealtimeIdentity } from '../../lib/supabase.js';
import { useClock } from '../../lib/use-clock.js';
import { useDocumentTitle } from '../../lib/use-document-title.js';

const NAV_LINK_BASE =
  'flex min-h-11 items-center gap-3 rounded-md border-l-2 px-3 text-body-sm font-medium outline-none transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600';

function navLinkClass({ isActive }) {
  return cn(
    NAV_LINK_BASE,
    isActive
      ? 'border-brand-600 bg-brand-100 text-brand-700'
      : 'border-transparent text-text hover:bg-surface-muted',
  );
}

function ClinicClock({ timeZone }) {
  const now = useClock(30_000);
  return (
    <p className="tabular flex items-center gap-2 text-body-sm text-text-muted">
      <span>{formatClinicDate(now, timeZone)}</span>
      <span aria-hidden="true" className="text-border">
        |
      </span>
      <span>{formatClinicTime(now, timeZone)}</span>
    </p>
  );
}

function SidebarContent({ data, onNavigate, onSignOut, signingOut }) {
  const activeClinic = data.activeClinic;
  const user = data.user;
  const role = activeClinic?.role || null;
  const canManageClinic = role === 'CLINIC_ADMIN';
  const canOpenDoctorPage = role === 'DOCTOR' || role === 'CLINIC_ADMIN';
  const canOpenPatients = canReadPatients(role);
  const canOpenAppointments = canReadAppointments(role);
  const canOpenQueue = canReadQueue(role);
  const canOpenConsultations = canReadClinical(role);
  const canOpenLab = canReadLab(role);
  const canOpenAnalytics = canReadAnalytics(role);
  const canOpenAudit = canReadClinicAudit(role);
  const isPlatformAdmin = user.platformRole === 'SUPER_ADMIN';

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-col gap-4 p-4">
        <Link
          to="/app"
          onClick={onNavigate}
          aria-label="OPDFlow clinic home"
          className="self-start rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
        >
          <Logo />
        </Link>
        <ClinicSwitcher activeClinic={activeClinic} memberships={data.memberships} onSwitched={onNavigate} />
      </div>

      <nav aria-label="Clinic" className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        <ul className="flex flex-col gap-1">
          <li>
            <NavLink to="/app" end onClick={onNavigate} className={navLinkClass}>
              <LayoutDashboard aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.75} />
              Overview
            </NavLink>
          </li>
          {canOpenPatients ? (
            <li>
              <NavLink to="/app/patients" onClick={onNavigate} className={navLinkClass}>
                <UserRound aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.75} />
                Patients
              </NavLink>
            </li>
          ) : null}
          {canOpenAppointments ? (
            <li>
              <NavLink to="/app/appointments" onClick={onNavigate} className={navLinkClass}>
                <CalendarDays aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.75} />
                Appointments
              </NavLink>
            </li>
          ) : null}
          {canOpenQueue ? (
            <li>
              <NavLink to="/app/queue" onClick={onNavigate} className={navLinkClass}>
                <ListOrdered aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.75} />
                Queue
              </NavLink>
            </li>
          ) : null}
          {canOpenConsultations ? (
            <li>
              <NavLink to="/app/consultations" onClick={onNavigate} className={navLinkClass}>
                <ClipboardList aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.75} />
                Consultations
              </NavLink>
            </li>
          ) : null}
          {canOpenLab ? (
            <li>
              <NavLink to="/app/lab" onClick={onNavigate} className={navLinkClass}>
                <FlaskConical aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.75} />
                Lab
              </NavLink>
            </li>
          ) : null}
          {canOpenAnalytics ? (
            <li>
              <NavLink to="/app/analytics" onClick={onNavigate} className={navLinkClass}>
                <BarChart3 aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.75} />
                Analytics
              </NavLink>
            </li>
          ) : null}
          {canOpenAudit ? (
            <li>
              <NavLink to="/app/audit" onClick={onNavigate} className={navLinkClass}>
                <ScrollText aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.75} />
                Audit log
              </NavLink>
            </li>
          ) : null}
          {canManageClinic ? (
            <li>
              <NavLink to="/app/staff" onClick={onNavigate} className={navLinkClass}>
                <Users aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.75} />
                Staff
              </NavLink>
            </li>
          ) : null}
          {canOpenDoctorPage ? (
            <li>
              <NavLink to="/app/doctor" onClick={onNavigate} className={navLinkClass}>
                <Stethoscope aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.75} />
                Doctor settings
              </NavLink>
            </li>
          ) : null}
          {canManageClinic ? (
            <li>
              <NavLink to="/app/settings" onClick={onNavigate} className={navLinkClass}>
                <Settings aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.75} />
                Clinic settings
              </NavLink>
            </li>
          ) : null}
          {activeClinic?.slug ? (
            <li>
              <a
                href={`/display/${activeClinic.slug}`}
                target="_blank"
                rel="noreferrer"
                onClick={onNavigate}
                className={cn(NAV_LINK_BASE, 'border-transparent text-text hover:bg-surface-muted')}
              >
                <MonitorPlay aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.75} />
                <span className="min-w-0 flex-1">Waiting-room display</span>
                <ExternalLink aria-hidden="true" className="size-4 shrink-0 text-text-muted" />
              </a>
            </li>
          ) : null}
          {isPlatformAdmin ? (
            <li>
              <Link
                to="/platform"
                onClick={onNavigate}
                className={cn(NAV_LINK_BASE, 'border-transparent text-text hover:bg-surface-muted')}
              >
                <ShieldCheck aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.75} />
                Platform console
              </Link>
            </li>
          ) : null}
        </ul>
      </nav>

      <div className="border-t border-border p-4">
        <div className="flex items-center gap-3">
          <Avatar name={user.name} />
          <div className="min-w-0 flex-1">
            <p className="truncate text-body-sm font-semibold text-text" title={user.name}>
              {user.name}
            </p>
            <p className="truncate text-label text-text-muted" title={user.email}>
              {user.email}
            </p>
          </div>
        </div>
        <Button variant="secondary" size="sm" className="mt-3 w-full" onClick={onSignOut} loading={signingOut}>
          Sign out
        </Button>
      </div>
    </div>
  );
}

function AppLayoutInner() {
  const { data } = useMe();
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [mobileOpen, setMobileOpen] = useState(false);
  const activeClinic = data?.activeClinic || null;
  const timeZone = activeClinic?.timezone || 'Asia/Kathmandu';
  const pageTitle =
    location.pathname === '/app'
      ? 'Overview'
      : /^\/app\/patients\/[^/]+/.test(location.pathname)
        ? 'Patient record'
        : location.pathname.startsWith('/app/patients')
          ? 'Patients'
          : location.pathname.startsWith('/app/appointments')
            ? 'Appointments'
            : location.pathname.startsWith('/app/queue')
              ? 'Queue'
              : /^\/app\/consultations\/[^/]+/.test(location.pathname)
                ? 'Consultation'
                : location.pathname.startsWith('/app/consultations')
                  ? 'Consultations'
              : location.pathname.startsWith('/app/lab')
                ? 'Lab'
              : location.pathname.startsWith('/app/analytics')
                ? 'Analytics'
              : location.pathname.startsWith('/app/audit')
                ? 'Audit log'
              : location.pathname.startsWith('/app/staff')
              ? 'Staff'
              : location.pathname.startsWith('/app/settings')
                ? 'Clinic settings'
                : location.pathname.startsWith('/app/doctor')
                  ? 'Doctor settings'
                  : 'Clinic';

  useDocumentTitle(pageTitle);

  const signOutMutation = useMutation({
    mutationFn: signOut,
    onSuccess: () => {
      try {
        window.sessionStorage.removeItem(SESSION_ACTIVE_KEY);
      } catch {
        // Storage can be unavailable in privacy modes; sign-out still clears the cookie.
      }
      resetRealtimeIdentity();
      queryClient.clear();
      navigate('/login', { replace: true });
    },
    onError: (error) => {
      toast({
        title: 'Sign out failed',
        description: error?.message || 'OPDFlow could not end your session. Try again.',
        tone: 'danger',
      });
    },
  });

  const handleSignOut = () => {
    if (signOutMutation.isPending) return;
    setMobileOpen(false);
    signOutMutation.mutate();
  };

  // Sign-out clears the cached /api/me query; the session guard unmounts this
  // shell on the next render, so skip one frame rather than reading undefined.
  if (!data) return null;

  return (
    <div className="min-h-dvh bg-bg">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-surface focus:px-4 focus:py-2 focus:text-label focus:font-semibold focus:text-brand-700 focus:outline-2 focus:outline-brand-600"
      >
        Skip to main content
      </a>

      <OfflineBanner />

      <div className="lg:grid lg:grid-cols-[248px_minmax(0,1fr)]">
        <aside className="hidden border-r border-border bg-surface lg:sticky lg:top-0 lg:flex lg:h-dvh lg:flex-col">
          <SidebarContent
            data={data}
            onNavigate={() => setMobileOpen(false)}
            onSignOut={handleSignOut}
            signingOut={signOutMutation.isPending}
          />
        </aside>

        <div className="min-w-0">
          <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-border bg-surface px-4 sm:px-6">
            <div className="flex min-w-0 items-center gap-3">
              <button
                type="button"
                aria-label="Open navigation menu"
                onClick={() => setMobileOpen(true)}
                className="inline-flex size-11 shrink-0 items-center justify-center rounded-md text-text hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 lg:hidden"
              >
                <Menu aria-hidden="true" className="size-5" strokeWidth={1.75} />
              </button>
              <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-2 text-body-sm">
                {activeClinic?.displayName ? (
                  <>
                    <span className="hidden min-w-0 truncate text-text-muted md:inline" title={activeClinic.displayName}>
                      {activeClinic.displayName}
                    </span>
                    <span aria-hidden="true" className="hidden text-border md:inline">
                      /
                    </span>
                  </>
                ) : null}
                <span className="truncate font-semibold text-text" aria-current="page">
                  {pageTitle}
                </span>
              </nav>
            </div>

            <div className="flex items-center gap-3">
              <span className="hidden md:inline-flex">
                <ClinicClock timeZone={timeZone} />
              </span>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    aria-label={`Account menu for ${data.user.name}`}
                    className="inline-flex min-h-11 items-center gap-2 rounded-md px-2 text-text hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
                  >
                    <Avatar name={data.user.name} size="sm" />
                    <span className="hidden max-w-40 truncate text-body-sm font-medium md:inline">
                      {data.user.name}
                    </span>
                    <ChevronDown aria-hidden="true" className="size-4 text-text-muted" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuLabel>
                    <span className="block text-body-sm font-semibold text-text">{data.user.name}</span>
                    <span className="block text-label font-normal text-text-muted">{data.user.email}</span>
                  </DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  {data.user.platformRole === 'SUPER_ADMIN' ? (
                    <>
                      <DropdownMenuItem asChild>
                        <Link to="/platform">
                          <ShieldCheck aria-hidden="true" className="size-4" />
                          Platform console
                        </Link>
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                    </>
                  ) : null}
                  <DropdownMenuItem onSelect={handleSignOut} disabled={signOutMutation.isPending}>
                    <LogOut aria-hidden="true" className="size-4" />
                    Sign out
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </header>

          <main id="main-content" className="mx-auto w-full max-w-[1440px] px-4 py-6 sm:px-6 lg:py-8">
            <Outlet />
          </main>
        </div>
      </div>

      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent side="left" title="Menu" className="p-0">
          <SidebarContent
            data={data}
            onNavigate={() => setMobileOpen(false)}
            onSignOut={handleSignOut}
            signingOut={signOutMutation.isPending}
          />
        </SheetContent>
      </Sheet>
    </div>
  );
}

export function AppLayout() {
  return (
    <RequireSession>
      <ToastProvider>
        <TooltipProvider>
          <AppLayoutInner />
        </TooltipProvider>
      </ToastProvider>
    </RequireSession>
  );
}
