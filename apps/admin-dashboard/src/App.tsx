import { createContext, useContext, useEffect, useState } from 'react';
import { BrowserRouter, Navigate, NavLink, Outlet, Route, Routes, useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import type { PublicUser } from '@barber/api-client';
import { api, apiContext } from './lib/api';
import { useI18n } from './lib/i18n';
import { Loading, Scissors } from './ui';
import { LoginPage } from './pages/Login';
import { OverviewPage } from './pages/Overview';
import { SalonsPage } from './pages/Salons';
import { SubscriptionsPage } from './pages/Subscriptions';
import { PaymentsPage } from './pages/Payments';
import { PlansPage } from './pages/Plans';
import { UsersPage } from './pages/Users';
import { AuditPage } from './pages/Audit';

interface Auth { user: PublicUser | null; setUser: (u: PublicUser | null) => void }
const AuthCtx = createContext<Auth>({ user: null, setUser: () => undefined });
export const useAuth = () => useContext(AuthCtx);

function Shell() {
  const { t, lang, setLang } = useI18n();
  const { user, setUser } = useAuth();
  const qc = useQueryClient();
  const navigate = useNavigate();
  if (!user) return <Navigate to="/login" replace />;
  const links: [string, string][] = [
    ['/', 'nav.overview'], ['/salons', 'nav.salons'], ['/subscriptions', 'nav.subscriptions'], ['/payments', 'nav.payments'],
    ['/plans', 'nav.plans'], ['/users', 'nav.users'], ['/audit', 'nav.audit'],
  ];
  return (
    <div className="shell">
      <aside>
        <strong className="brand"><Scissors />{t('app.title')}</strong>
        <nav>{links.map(([to, k]) => <NavLink key={to} to={to} end={to === '/'}>{t(k)}</NavLink>)}</nav>
        <div className="aside-foot">
          <span className="muted">{user.full_name}</span>
          <button className="btn ghost" onClick={() => setLang(lang === 'ar' ? 'en' : 'ar')}>{lang === 'ar' ? 'English' : 'العربية'}</button>
          <button className="btn ghost" onClick={async () => { await api.auth.logout(); qc.clear(); setUser(null); navigate('/login'); }}>{t('nav.signOut')}</button>
        </div>
      </aside>
      <main><Outlet /></main>
    </div>
  );
}

export function App() {
  const [user, setUser] = useState<PublicUser | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    apiContext.onExpired(() => setUser(null));
    // Restore the session after a reload (refresh token in sessionStorage).
    (async () => {
      try {
        if (await api.tokens.get()) {
          const me = await api.auth.me();
          setUser(me.user.is_platform_admin ? me.user : null);
        }
      } catch { /* signed out */ } finally { setReady(true); }
    })();
  }, []);
  if (!ready) return <Loading />;
  return (
    <AuthCtx.Provider value={{ user, setUser }}>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route element={<Shell />}>
            <Route index element={<OverviewPage />} />
            <Route path="salons" element={<SalonsPage />} />
            <Route path="subscriptions" element={<SubscriptionsPage />} />
            <Route path="payments" element={<PaymentsPage />} />
            <Route path="plans" element={<PlansPage />} />
            <Route path="users" element={<UsersPage />} />
            <Route path="audit" element={<AuditPage />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthCtx.Provider>
  );
}
