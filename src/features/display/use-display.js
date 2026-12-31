import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '../../lib/api.js';
import { realtimePollingInterval, useRealtimeChannel } from '../../lib/use-realtime-channel.js';
import { useMe } from '../auth/use-me.js';
import { DISPLAY_POLL_MS, displayLiveTopic } from './display-connection.js';

export function useDisplay(slug) {
  const me = useMe();
  const activeClinic = me.data?.activeClinic || null;
  const liveTopic = displayLiveTopic(slug, activeClinic);
  const liveEligible = Boolean(liveTopic);

  const realtimeStatus = useRealtimeChannel(liveTopic, {
    event: 'display.state.changed',
    queryKeys: [['public-display', slug]],
    enabled: liveEligible,
  });

  const query = useQuery({
    queryKey: ['public-display', slug],
    queryFn: () => apiFetch(`/api/public/display/${encodeURIComponent(slug)}`),
    enabled: Boolean(slug),
    refetchInterval: realtimePollingInterval(realtimeStatus, DISPLAY_POLL_MS),
    refetchIntervalInBackground: false,
    retry: 1,
    staleTime: 0,
  });

  return { ...query, realtimeStatus, liveEligible };
}
