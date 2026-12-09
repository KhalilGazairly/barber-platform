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
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      // Don't retry client errors (4xx): they won't change on retry.
      retry: (n, e) => !(e instanceof ApiError && e.status < 500) && n < 2,
    },
  },
});

function Routes() {
  const { t } = useI18n();
  return (
    <Stack screenOptions={{ headerBackTitle: '', headerTitleStyle: font('bold') }}>
      <Stack.Screen name="index" options={{ headerShown: false }} />
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="salons" options={{ title: t('salons.title') }} />
      <Stack.Screen name="login" options={{ title: t('login.title') }} />
      <Stack.Screen name="book/index" options={{ title: t('book.title') }} />
      <Stack.Screen name="appointment/[id]" options={{ title: t('appt.title') }} />
      <Stack.Screen name="queue/join" options={{ title: t('queue.join') }} />
      <Stack.Screen name="queue/[id]" options={{ title: t('home.inQueue') }} />
    </Stack>
  );
}

export default function RootLayout() {
  const [lang, setLang] = useState<Lang | null>(null);
  const fontsReady = useCairoFonts();
  useEffect(() => {
    prefs.get('barber.lang').then((l) => {
      const v = l === 'en' ? 'en' : 'ar';
      apiContext.setLang(v);
      setLang(v);
    });
  }, []);
  if (!lang || !fontsReady) return null;
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <QueryClientProvider client={queryClient}>
          <I18nProvider dicts={dicts} initial={lang} onChange={(l) => { apiContext.setLang(l); void prefs.set('barber.lang', l); }}>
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
