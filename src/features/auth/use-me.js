import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '../../lib/api.js';

export const ME_QUERY_KEY = ['me'];

export function useMe(options = {}) {
  return useQuery({
    queryKey: ME_QUERY_KEY,
    queryFn: () => apiFetch('/api/me'),
    retry: false,
    ...options,
  });
}
