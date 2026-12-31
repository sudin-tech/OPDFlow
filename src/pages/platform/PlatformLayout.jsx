import { useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Activity, Building2, ChevronDown, ClipboardList, LogOut, Menu, ShieldCheck } from 'lucide-react';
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
import { EmptyState } from '../../components/ui/EmptyState.jsx';
import { Sheet, SheetContent } from '../../components/ui/Sheet.jsx';
import { ToastProvider, useToast } from '../../components/ui/Toast.jsx';
import { TooltipProvider } from '../../components/ui/Tooltip.jsx';
import { OfflineBanner } from '../../components/app/OfflineBanner.jsx';
import { RequireSession } from '../../features/auth/RequireSession.jsx';
import { useMe } from '../../features/auth/use-me.js';
import { signOut } from '../../features/auth/auth-api.js';
import { SESSION_ACTIVE_KEY } from '../../features/auth/navigation.js';
import { cn } from '../../lib/cn.js';
import { resetRealtimeIdentity } from '../../lib/supabase.js';
import { useDocumentTitle } from '../../lib/use-document-title.js';

const NAV_LINK_BASE =
  'flex min-h-11 items-center gap-3 rounded-md border-l-2 px-3 text-body-sm font-medium outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600';

function navLinkClass({ isActive }) {
  return cn(
    NAV_LINK_BASE,
    isActive
      ? 'border-brand-600 bg-brand-100 text-brand-700'
      : 'border-transparent text-text hover:bg-surface-muted',
  );
}

function PlatformSidebar({ data, onNavigate, onSignOut, signingOut }) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-col gap-2 p-4">
        <Link
          to="/platform"
          onClick={onNavigate}
          aria-label="OPDFlow platform console home"
          className="self-start rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
        >
          <Logo />
        </Link>
        <p className="flex items-center gap-1.5 text-label font-semibold text-text-muted">
          <ShieldCheck aria-hidden="true" className="size-4" strokeWidth={1.75} />
          Platform console
        </p>
      </div>

      <nav aria-label="Platform" className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        <ul className="flex flex-col gap-1">
          <li>
            <NavLink to="/platform" end onClick={onNavigate} className={navLinkClass}>
              <Building2 aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.75} />
              Clinics
            </NavLink>
          </li>
          <li>
            <NavLink to="/platform/audit" onClick={onNavigate} className={navLinkClass}>
              <ClipboardList aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.75} />
              Platform audit
            </NavLink>
          </li>
          <li>
            <NavLink to="/platform/realtime" onClick={onNavigate} className={navLinkClass}>
              <Activity aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.75} />
              Realtime queue
            </NavLink>
          </li>
        </ul>
      </nav>

      <div className="border-t border-border p-4">
        <div className="flex items-center gap-3">
          <Avatar name={data.user.name} />
          <div className="min-w-0 flex-1">
            <p className="truncate text-body-sm font-semibold text-text" title={data.user.name}>
              {data.user.name}
            </p>
            <p className="truncate text-label text-text-muted" title={data.user.email}>
              {data.user.email}
            </p>
          </div>
        </div>
        <Button variant="secondary" size="sm" className="mt-3 w-full" onClick={onSignOut} loading={signingOut}>
          <LogOut aria-hidden="true" className="size-4" />
          Sign out
        </Button>
      </div>
    </div>
  );
}

function PlatformLayoutInner() {
  const { data } = useMe();
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [mobileOpen, setMobileOpen] = useState(false);
  const isPlatformAdmin = data.user.platformRole === 'SUPER_ADMIN';

  const pageTitle =
    location.pathname === '/platform' || location.pathname === '/platform/clinics'
      ? 'Clinics'
      : location.pathname.startsWith('/platform/clinics/')
        ? 'Clinic record'
        : location.pathname.startsWith('/platform/audit')
          ? 'Platform audit'
          : location.pathname.startsWith('/platform/realtime')
            ? 'Realtime status'
            : 'Platform';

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

  if (!isPlatformAdmin) {
    return (
      <main id="main-content" className="flex min-h-dvh flex-col items-center justify-center bg-bg px-4 py-12">
        <div className="flex w-full max-w-[520px] flex-col gap-6">
          <Logo />
          <EmptyState
            title="Platform console access is restricted"
            description="This console is for platform administrators only. Clinic staff manage their clinic from the clinic workspace, and platform administrators never access patient records here."
            action={
              <Button asChild variant="secondary">
                <Link to={data.activeClinic ? '/app' : '/'}>
                  {data.activeClinic ? 'Back to clinic workspace' : 'Back to home'}
                </Link>
              </Button>
            }
          />
        </div>
      </main>
    );
  }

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
          <PlatformSidebar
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
                aria-label="Open platform navigation menu"
                onClick={() => setMobileOpen(true)}
                className="inline-flex size-11 shrink-0 items-center justify-center rounded-md text-text hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 lg:hidden"
              >
                <Menu aria-hidden="true" className="size-5" strokeWidth={1.75} />
              </button>
              <span className="truncate text-body-sm font-semibold text-text">{pageTitle}</span>
            </div>

            <div className="flex items-center gap-3">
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
                  {data.activeClinic ? (
                    <>
                      <DropdownMenuItem asChild>
                        <Link to="/app">
                          <Building2 aria-hidden="true" className="size-4" />
                          Clinic workspace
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
        <SheetContent side="left" title="Platform menu" className="p-0">
          <PlatformSidebar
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

export function PlatformLayout() {
  return (
    <RequireSession>
      <ToastProvider>
        <TooltipProvider>
          <PlatformLayoutInner />
        </TooltipProvider>
      </ToastProvider>
    </RequireSession>
  );
}
