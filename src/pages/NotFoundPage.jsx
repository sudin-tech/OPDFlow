import { Link } from 'react-router';

export function NotFoundPage() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-2xl flex-col justify-center px-4 py-12 sm:px-6">
      <p className="font-display text-lg font-bold text-brand-700">OPDFlow</p>
      <h1 className="mt-6 font-display text-3xl font-bold leading-tight text-text">Page not found</h1>
      <p className="mt-3 text-body text-text-muted">
        The page you requested does not exist. Check the address or return to the home page.
      </p>
      <div className="mt-6">
        <Link
          to="/"
          className="inline-flex min-h-11 items-center rounded-md bg-brand-600 px-4 text-label font-semibold text-white hover:bg-brand-700"
        >
          Go to home
        </Link>
      </div>
    </main>
  );
}
