import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { prefs } from '@barber/mobile-core';
import { api, apiContext, tokens } from './api';

interface Session {
  ready: boolean;
  salonId: string | null;
  salonName: string | null;
  signedIn: boolean;
  selectSalon: (id: string, name: string) => Promise<void>;
  markSignedIn: () => void;
  signOut: () => Promise<void>;
}

const Ctx = createContext<Session | null>(null);
const SALON_KEY = 'barber.customer.salon';

/**
 * Customer accounts are local to one salon (decision #1): switching salon
 * ends the current session, and the app keeps one selected salon at a time.
 */
export function SessionProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [ready, setReady] = useState(false);
  const [salon, setSalon] = useState<{ id: string; name: string } | null>(null);
  const [signedIn, setSignedIn] = useState(false);

  useEffect(() => {
    (async () => {
      const raw = await prefs.get(SALON_KEY);
      const s = raw ? (JSON.parse(raw) as { id: string; name: string }) : null;
      setSalon(s);
      apiContext.setSalon(s?.id ?? null);
      setSignedIn(!!(s && (await tokens.get())));
      setReady(true);
    })();
    apiContext.onExpired(() => setSignedIn(false));
  }, []);

  const signOut = useCallback(async () => {
    await api.auth.logout();
    qc.clear();
    setSignedIn(false);
  }, [qc]);

  const selectSalon = useCallback(async (id: string, name: string) => {
    if (salon?.id !== id && signedIn) await signOut();
    await prefs.set(SALON_KEY, JSON.stringify({ id, name }));
    apiContext.setSalon(id);
    setSalon({ id, name });
  }, [salon, signedIn, signOut]);

  const value = useMemo<Session>(() => ({
    ready, salonId: salon?.id ?? null, salonName: salon?.name ?? null, signedIn,
    selectSalon, markSignedIn: () => setSignedIn(true), signOut,
  }), [ready, salon, signedIn, selectSalon, signOut]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession(): Session {
  const v = useContext(Ctx);
  if (!v) throw new Error('useSession outside SessionProvider');
  return v;
}
