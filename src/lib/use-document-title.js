import { useEffect } from 'react';

/** Set the document title for a route without leaking clinic or patient data. */
export function useDocumentTitle(title) {
  useEffect(() => {
    document.title = title ? `${title} | OPDFlow` : 'OPDFlow';
  }, [title]);
}
