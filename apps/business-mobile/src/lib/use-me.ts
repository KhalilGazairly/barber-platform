import { useQuery } from '@tanstack/react-query';
import { api } from './api';
import { useSession } from './session';

/** The signed-in member as the API resolves them for this salon (role, branch, linked barber). */
export function useMe() {
  const { membership } = useSession();
  return useQuery({ queryKey: ['salon', 'current', membership?.salon_id], queryFn: api.salon.current, enabled: !!membership, staleTime: 60_000 });
}
