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
  {
    path: '/app',
    element: loaded(<AppLayout />),
    children: [{ index: true, element: loaded(<OverviewPage />) }],
  },
  { path: '/display/:clinicSlug', element: loaded(<DisplayPage />) },
  { path: '*', element: <NotFoundPage /> },
]);
