import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '../../lib/api.js';

export function useDisplay(slug) {
  return useQuery({
    queryKey: ['public-display', slug],
    queryFn: () => apiFetch(`/api/public/display/${encodeURIComponent(slug)}`),
    enabled: Boolean(slug),
    refetchInterval: 5_000,
    refetchIntervalInBackground: false,
    retry: 1,
    staleTime: 0,
  });
}
