import { useEffect, useState } from 'react';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiError } from '@barber/api-client';
import { I18nProvider, Lang, font, prefs, useCairoFonts, useI18n } from '@barber/mobile-core';
import { apiContext } from '../lib/api';
import { SessionProvider } from '../lib/session';
import { dicts } from '../lib/strings';

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 15_000, retry: (n, e) => !(e instanceof ApiError && e.status < 500) && n < 2 } },
});

function Routes() {
  const { t } = useI18n();
  return (
    <Stack screenOptions={{ headerBackTitle: '', headerTitleStyle: font('bold') }}>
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
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <QueryClientProvider client={queryClient}>
          <I18nProvider dicts={dicts} initial={lang} onChange={(l: Lang) => { apiContext.setLang(l); void prefs.set('barber.lang', l); }}>
            <SessionProvider>
              <StatusBar style="auto" />
              <Routes />
            </SessionProvider>
          </I18nProvider>
        </QueryClientProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
