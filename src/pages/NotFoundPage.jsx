import { Link } from 'react-router';
import { ArrowLeft } from 'lucide-react';
import { BrandMark } from '../components/ui/BrandMark.jsx';
import { Button } from '../components/ui/Button.jsx';
import { useDocumentTitle } from '../lib/use-document-title.js';

export function NotFoundPage() {
  useDocumentTitle('Page not found');

  return (
    <div className="flex min-h-dvh flex-col bg-bg">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-surface focus:px-4 focus:py-2 focus:text-label focus:font-semibold focus:text-brand-700 focus:outline-2 focus:outline-brand-600"
      >
        Skip to main content
      </a>
      <header className="mx-auto flex w-full max-w-[1200px] items-center px-4 py-5 sm:px-6">
        <Link to="/" aria-label="OPDFlow home" className="rounded-sm">
          <BrandMark />
        </Link>
      </header>
      <main id="main-content" className="mx-auto flex w-full max-w-[680px] flex-1 flex-col justify-center px-4 py-12 sm:px-6">
        <p className="text-label font-semibold text-brand-700">Error 404</p>
        <h1 className="mt-3 font-display text-display-sm font-bold leading-tight text-text">Page not found</h1>
        <p className="mt-3 max-w-[520px] text-body text-text-muted">
          The address you opened does not match a page in OPDFlow. Check the link or return to the home page.
        </p>
        <div className="mt-6">
          <Button asChild>
            <Link to="/">
              <ArrowLeft aria-hidden="true" className="size-4" />
              Go to home
            </Link>
          </Button>
        </div>
      </main>
    </div>
  );
}
