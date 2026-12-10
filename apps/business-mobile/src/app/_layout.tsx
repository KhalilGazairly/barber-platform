import { ReactNode, useEffect, useState } from 'react';
import { DarkTheme, Stack, ThemeProvider, router, usePathname } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiError } from '@barber/api-client';
import { darkColors } from '@barber/design-system';
import { I18nProvider, Lang, prefs, useCairoFonts, useHeaderOptions, useI18n } from '@barber/mobile-core';
import { apiContext } from '../lib/api';
import { SessionProvider, useSession } from '../lib/session';
import { dicts } from '../lib/strings';

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 15_000, retry: (n, e) => !(e instanceof ApiError && e.status < 500) && n < 2 } },
});

/** Dark navigation chrome so no white flashes between screens. */
const c = darkColors;
const NAV_THEME = { ...DarkTheme, colors: { ...DarkTheme.colors, primary: c.primary, background: c.background, card: c.background, text: c.text, border: c.border, notification: c.danger } };

/**
 * Screens mount once the saved sign-in is restored, so a cold start on a deep link
 * (a notification, a bookmark on web) doesn't fire requests without a token; a signed-out
 * visit to an inner screen goes to sign-in.
 */
const PUBLIC = new Set(['/', '/login', '/register', '/forgot-password']);
function AfterSession({ children }: { children: ReactNode }) {
  const s = useSession();
  const path = usePathname();
  const out = s.ready && !s.user && !PUBLIC.has(path);
  useEffect(() => { if (out) router.replace('/login'); }, [out]);
  // The navigator stays mounted (expo-router can only navigate once it is), and moves to sign-in.
  return s.ready ? <>{children}</> : null;
}

function Routes() {
  const { t } = useI18n();
  const header = useHeaderOptions();
  return (
    <Stack screenOptions={{ headerBackTitle: '', ...header }}>
      <Stack.Screen name="index" options={{ headerShown: false }} />
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="login" options={{ title: t('login.title') }} />
      <Stack.Screen name="register" options={{ title: '' }} />
      <Stack.Screen name="forgot-password" options={{ title: '' }} />
      <Stack.Screen name="setup/team" options={{ title: t('team.title') }} />
      <Stack.Screen name="payouts/index" options={{ title: t('po.title') }} />
      <Stack.Screen name="payouts/[id]" options={{ title: '' }} />
      <Stack.Screen name="select" options={{ title: '' }} />
      <Stack.Screen name="invoice/new" options={{ title: t('inv.new') }} />
      <Stack.Screen name="invoice/[id]" options={{ title: t('inv.title') }} />
      <Stack.Screen name="customer/[id]" options={{ title: '' }} />
      <Stack.Screen name="photos" options={{ title: t('photos.title') }} />
      <Stack.Screen name="setup/index" options={{ title: t('setup.title') }} />
      <Stack.Screen name="setup/services" options={{ title: t('setup.services') }} />
      <Stack.Screen name="setup/service/[id]" options={{ title: '' }} />
      <Stack.Screen name="setup/barbers" options={{ title: t('setup.barbers') }} />
      <Stack.Screen name="setup/barber/[id]" options={{ title: '' }} />
      <Stack.Screen name="setup/hours" options={{ title: t('setup.hours') }} />
      <Stack.Screen name="setup/booking" options={{ title: t('setup.booking') }} />
      <Stack.Screen name="setup/commissions" options={{ title: t('setup.commissions') }} />
      <Stack.Screen name="setup/loyalty" options={{ title: t('setup.loyalty') }} />
      <Stack.Screen name="setup/memberships" options={{ title: t('setup.memberships') }} />
      <Stack.Screen name="reports" options={{ title: t('rep.title') }} />
      <Stack.Screen name="cash" options={{ title: t('cash.title') }} />
      <Stack.Screen name="expenses" options={{ title: t('exp.title') }} />
    </Stack>
  );
}

export default function RootLayout() {
  const [lang, setLang] = useState<Lang | null>(null);
  const fontsReady = useCairoFonts();
  useEffect(() => {
    prefs.get('barber.lang').then((l) => { const v: Lang = l === 'en' ? 'en' : 'ar'; apiContext.setLang(v); setLang(v); });
  }, []);
  if (!lang || !fontsReady) return null;
  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: NAV_THEME.colors.background }}>
      <ThemeProvider value={NAV_THEME}>
      <SafeAreaProvider>
        <QueryClientProvider client={queryClient}>
          <I18nProvider dicts={dicts} initial={lang} onChange={(l: Lang) => { apiContext.setLang(l); void prefs.set('barber.lang', l); }}>
            <SessionProvider>
              <StatusBar style="light" />
              <AfterSession><Routes /></AfterSession>
            </SessionProvider>
          </I18nProvider>
        </QueryClientProvider>
      </SafeAreaProvider>
      </ThemeProvider>
    </GestureHandlerRootView>
  );
}
