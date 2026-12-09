import { useQuery } from '@tanstack/react-query';
import { api } from './api';
import { useSession } from './session';

export function useSalonProfile() {
  const { salonId } = useSession();
  return useQuery({ queryKey: ['salon', salonId], queryFn: () => api.discovery.salon(salonId!), enabled: !!salonId, staleTime: 5 * 60_000 });
}

export function useServices(branchId?: string) {
  const { salonId } = useSession();
  return useQuery({ queryKey: ['services', salonId, branchId], queryFn: () => api.discovery.services(salonId!, branchId), enabled: !!salonId });
}

export function useStaff(branchId?: string) {
  const { salonId } = useSession();
  return useQuery({ queryKey: ['staff', salonId, branchId], queryFn: () => api.discovery.staff(salonId!, branchId), enabled: !!salonId });
}

export const serviceName = (s: { name_ar: string; name_en: string | null }, lang: 'ar' | 'en') => (lang === 'en' && s.name_en ? s.name_en : s.name_ar);
