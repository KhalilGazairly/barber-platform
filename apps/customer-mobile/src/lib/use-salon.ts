import { useQuery } from '@tanstack/react-query';
import type { IconName } from '@barber/mobile-core';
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

/** An icon for a service, from words in its name; scissors when nothing matches. */
export function serviceIcon(s: { name_ar: string; name_en: string | null }): IconName {
  const n = `${s.name_ar} ${s.name_en ?? ''}`.toLowerCase();
  if (/صبغ|لون|color|colour|dye/.test(n)) return 'color-palette-outline';
  if (/غسيل|استشوار|wash|blow/.test(n)) return 'water-outline';
  if (/بشرة|ماسك|تنظيف|facial|skin|mask/.test(n)) return 'sparkles-outline';
  if (/أطفال|اطفال|kid|child/.test(n)) return 'happy-outline';
  if (/قص|cut/.test(n)) return 'cut-outline';
  if (/ذقن|لحية|حلاقة|beard|shave/.test(n)) return 'brush-outline';
  return 'cut-outline';
}
