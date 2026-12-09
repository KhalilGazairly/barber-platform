import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { Membership, PublicUser } from '@barber/api-client';
import { prefs } from '@barber/mobile-core';
import { api, apiContext, tokens } from './api';

interface Session {
  ready: boolean;
  user: PublicUser | null;
  memberships: Membership[];
  membership: Membership | null;
  /** Branch the screens operate on: the user's fixed branch, or the one picked in settings. */
  branchId: string | null;
  can: (permission: string) => boolean;
  signedIn: (user: PublicUser, memberships: Membership[]) => Promise<void>;
  selectSalon: (salonId: string) => Promise<void>;
  selectBranch: (branchId: string) => Promise<void>;
  signOut: () => Promise<void>;
}

const Ctx = createContext<Session | null>(null);
const SALON_KEY = 'barber.business.salon';
const BRANCH_KEY = 'barber.business.branch';

export function SessionProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [ready, setReady] = useState(false);
  const [user, setUser] = useState<PublicUser | null>(null);
  const [memberships, setMemberships] = useState<Membership[]>([]);
  const [salonId, setSalonId] = useState<string | null>(null);
  const [pickedBranch, setPickedBranch] = useState<string | null>(null);

  const applySalon = useCallback(async (list: Membership[], preferred: string | null) => {
    const m = list.find((x) => x.salon_id === preferred) ?? (list.length === 1 ? list[0] : null);
    apiContext.setSalon(m?.salon_id ?? null);
    setSalonId(m?.salon_id ?? null);
    if (m) await prefs.set(SALON_KEY, m.salon_id);
  }, []);

  useEffect(() => {
    apiContext.onExpired(() => { setUser(null); setMemberships([]); });
    (async () => {
      try {
        if (await tokens.get()) {
          const me = await api.auth.me();
          setUser(me.user);
          setMemberships(me.salons);
          await applySalon(me.salons, await prefs.get(SALON_KEY));
          setPickedBranch(await prefs.get(BRANCH_KEY));
        }
      } catch {
        await tokens.set(null);
      } finally {
        setReady(true);
      }
    })();
  }, [applySalon]);

  const membership = memberships.find((m) => m.salon_id === salonId) ?? null;

  const signOut = useCallback(async () => {
    await api.auth.logout();
    qc.clear();
    setUser(null); setMemberships([]); setSalonId(null);
  }, [qc]);

  const value = useMemo<Session>(() => ({
    ready, user, memberships, membership,
    branchId: membership?.branch_id ?? pickedBranch,
    can: (p) => !!membership?.permissions.includes(p),
    signedIn: async (u, list) => { setUser(u); setMemberships(list); await applySalon(list, await prefs.get(SALON_KEY)); },
    selectSalon: async (id) => { qc.clear(); setPickedBranch(null); await prefs.set(BRANCH_KEY, ''); await applySalon(memberships, id); },
    selectBranch: async (id) => { setPickedBranch(id); await prefs.set(BRANCH_KEY, id); },
    signOut,
  }), [ready, user, memberships, membership, pickedBranch, applySalon, qc, signOut]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession(): Session {
  const v = useContext(Ctx);
  if (!v) throw new Error('useSession outside SessionProvider');
  return v;
}
