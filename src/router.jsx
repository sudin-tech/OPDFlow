import { Suspense, lazy } from 'react';
import { createBrowserRouter } from 'react-router';
import { LandingPage } from './pages/LandingPage.jsx';
import { NotFoundPage } from './pages/NotFoundPage.jsx';
import { RouteFallback } from './components/layout/RouteFallback.jsx';

const SignInPage = lazy(() => import('./pages/SignInPage.jsx').then((module) => ({ default: module.SignInPage })));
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
  {
    path: '/app',
    element: loaded(<AppLayout />),
    children: [{ index: true, element: loaded(<OverviewPage />) }],
  },
  { path: '/display/:clinicSlug', element: loaded(<DisplayPage />) },
  { path: '*', element: <NotFoundPage /> },
]);
