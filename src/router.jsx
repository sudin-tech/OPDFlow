/* eslint-disable react-refresh/only-export-components -- route module exports the router config, not components. */
import { Suspense, lazy } from 'react';
import { createBrowserRouter } from 'react-router';
import { LandingPage } from './pages/LandingPage.jsx';
import { NotFoundPage } from './pages/NotFoundPage.jsx';
import { RouteFallback } from './components/layout/RouteFallback.jsx';

const SignInPage = lazy(() => import('./pages/SignInPage.jsx').then((module) => ({ default: module.SignInPage })));
const AcceptInvitationPage = lazy(() =>
  import('./pages/AcceptInvitationPage.jsx').then((module) => ({ default: module.AcceptInvitationPage })),
);
const ForgotPasswordPage = lazy(() =>
  import('./pages/ForgotPasswordPage.jsx').then((module) => ({ default: module.ForgotPasswordPage })),
);
const ResetPasswordPage = lazy(() =>
  import('./pages/ResetPasswordPage.jsx').then((module) => ({ default: module.ResetPasswordPage })),
);
const AppLayout = lazy(() => import('./pages/app/AppLayout.jsx').then((module) => ({ default: module.AppLayout })));
const OverviewPage = lazy(() =>
  import('./pages/app/OverviewPage.jsx').then((module) => ({ default: module.OverviewPage })),
);
const StaffPage = lazy(() => import('./pages/app/StaffPage.jsx').then((module) => ({ default: module.StaffPage })));
const PatientsPage = lazy(() =>
  import('./pages/app/PatientsPage.jsx').then((module) => ({ default: module.PatientsPage })),
);
const PatientDetailPage = lazy(() =>
  import('./pages/app/PatientDetailPage.jsx').then((module) => ({ default: module.PatientDetailPage })),
);
const AppointmentsPage = lazy(() =>
  import('./pages/app/AppointmentsPage.jsx').then((module) => ({ default: module.AppointmentsPage })),
);
const QueuePage = lazy(() =>
  import('./pages/app/QueuePage.jsx').then((module) => ({ default: module.QueuePage })),
);
const ConsultationsPage = lazy(() =>
  import('./pages/app/ConsultationsPage.jsx').then((module) => ({ default: module.ConsultationsPage })),
);
const ConsultationDetailPage = lazy(() =>
  import('./pages/app/ConsultationDetailPage.jsx').then((module) => ({ default: module.ConsultationDetailPage })),
);
const SettingsPage = lazy(() =>
  import('./pages/app/SettingsPage.jsx').then((module) => ({ default: module.SettingsPage })),
);
const DoctorPage = lazy(() => import('./pages/app/DoctorPage.jsx').then((module) => ({ default: module.DoctorPage })));
const PlatformLayout = lazy(() =>
  import('./pages/platform/PlatformLayout.jsx').then((module) => ({ default: module.PlatformLayout })),
);
const PlatformClinicsPage = lazy(() =>
  import('./pages/platform/PlatformClinicsPage.jsx').then((module) => ({ default: module.PlatformClinicsPage })),
);
const PlatformClinicDetailPage = lazy(() =>
  import('./pages/platform/PlatformClinicDetailPage.jsx').then((module) => ({
    default: module.PlatformClinicDetailPage,
  })),
);
const PlatformAuditPage = lazy(() =>
  import('./pages/platform/PlatformAuditPage.jsx').then((module) => ({ default: module.PlatformAuditPage })),
);
const PlatformRealtimePage = lazy(() =>
  import('./pages/platform/PlatformRealtimePage.jsx').then((module) => ({ default: module.PlatformRealtimePage })),
);
const LabPage = lazy(() => import('./pages/app/LabPage.jsx').then((module) => ({ default: module.LabPage })));
const AnalyticsPage = lazy(() =>
  import('./pages/app/AnalyticsPage.jsx').then((module) => ({ default: module.AnalyticsPage })),
);
const ClinicAuditPage = lazy(() =>
  import('./pages/app/ClinicAuditPage.jsx').then((module) => ({ default: module.ClinicAuditPage })),
);
const SharePage = lazy(() => import('./pages/SharePage.jsx').then((module) => ({ default: module.SharePage })));
const DisplayPage = lazy(() =>
  import('./pages/DisplayPage.jsx').then((module) => ({ default: module.DisplayPage })),
);

function loaded(element) {
  return <Suspense fallback={<RouteFallback />}>{element}</Suspense>;
}

export const router = createBrowserRouter([
  { path: '/', element: <LandingPage /> },
  { path: '/login', element: loaded(<SignInPage />) },
  { path: '/accept-invitation', element: loaded(<AcceptInvitationPage />) },
  { path: '/forgot-password', element: loaded(<ForgotPasswordPage />) },
  { path: '/reset-password', element: loaded(<ResetPasswordPage />) },
  { path: '/share', element: loaded(<SharePage />) },
  {
    path: '/app',
    element: loaded(<AppLayout />),
    children: [
      { index: true, element: loaded(<OverviewPage />) },
      { path: 'patients', element: loaded(<PatientsPage />) },
      { path: 'patients/:id', element: loaded(<PatientDetailPage />) },
      { path: 'appointments', element: loaded(<AppointmentsPage />) },
      { path: 'queue', element: loaded(<QueuePage />) },
      { path: 'consultations', element: loaded(<ConsultationsPage />) },
      { path: 'consultations/:id', element: loaded(<ConsultationDetailPage />) },
      { path: 'lab', element: loaded(<LabPage />) },
      { path: 'analytics', element: loaded(<AnalyticsPage />) },
      { path: 'audit', element: loaded(<ClinicAuditPage />) },
      { path: 'staff', element: loaded(<StaffPage />) },
      { path: 'settings', element: loaded(<SettingsPage />) },
      { path: 'doctor', element: loaded(<DoctorPage />) },
    ],
  },
  {
    path: '/platform',
    element: loaded(<PlatformLayout />),
    children: [
      { index: true, element: loaded(<PlatformClinicsPage />) },
      { path: 'clinics/:id', element: loaded(<PlatformClinicDetailPage />) },
      { path: 'audit', element: loaded(<PlatformAuditPage />) },
      { path: 'realtime', element: loaded(<PlatformRealtimePage />) },
    ],
  },
  { path: '/display/:clinicSlug', element: loaded(<DisplayPage />) },
  { path: '*', element: <NotFoundPage /> },
]);
