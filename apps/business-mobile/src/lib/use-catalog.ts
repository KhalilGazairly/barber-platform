import { useQuery } from '@tanstack/react-query';
import { api } from './api';
import { useSession } from './session';

export function useBranches() {
  const { membership } = useSession();
  return useQuery({ queryKey: ['branches', membership?.salon_id], queryFn: api.branches.list, enabled: !!membership, staleTime: 5 * 60_000 });
}
export function useServices(branchId: string | null) {
  const { membership } = useSession();
  return useQuery({ queryKey: ['services', membership?.salon_id, branchId], queryFn: () => api.services.list(branchId ? { branch_id: branchId } : undefined), enabled: !!membership });
}
export function useStaff(branchId: string | null) {
  const { membership } = useSession();
  return useQuery({ queryKey: ['staff', membership?.salon_id, branchId], queryFn: () => api.staff.list(branchId ? { branch_id: branchId } : undefined), enabled: !!membership });
}
export const svcName = (s: { name_ar: string; name_en: string | null }, lang: 'ar' | 'en') => (lang === 'en' && s.name_en ? s.name_en : s.name_ar);
export const newKey = (p: string) => `${p}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
