import { useEffect, useState } from 'react';

/** A shared clock for clinic-local date/time labels. It never fabricates a time. */
export function useClock(intervalMs = 30_000) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}
