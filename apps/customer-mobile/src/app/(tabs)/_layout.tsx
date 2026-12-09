import type { ColorValue } from 'react-native';
import { Redirect, Tabs } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Loading, useI18n, useTheme } from '@barber/mobile-core';
import { useSession } from '../../lib/session';

type Icon = keyof typeof Ionicons.glyphMap;
const tab = (icon: Icon) => ({ color, size }: { color: string | ColorValue; size: number }) => <Ionicons name={icon} color={color as string} size={size} />;

export default function TabsLayout() {
  const { t } = useI18n();
  const theme = useTheme();
  const s = useSession();
  if (!s.ready) return <Loading />;
  if (!s.salonId) return <Redirect href="/salons" />;
  if (!s.signedIn) return <Redirect href="/login" />;
  return (
    <Tabs screenOptions={{ tabBarActiveTintColor: theme.colors.primary, headerTitleAlign: 'center' }}>
      <Tabs.Screen name="index" options={{ title: t('tab.home'), headerTitle: s.salonName ?? '', tabBarIcon: tab('home-outline') }} />
      <Tabs.Screen name="explore" options={{ title: t('tab.explore'), tabBarIcon: tab('cut-outline') }} />
      <Tabs.Screen name="bookings" options={{ title: t('tab.bookings'), tabBarIcon: tab('calendar-outline') }} />
      <Tabs.Screen name="loyalty" options={{ title: t('tab.loyalty'), tabBarIcon: tab('gift-outline') }} />
      <Tabs.Screen name="profile" options={{ title: t('tab.profile'), tabBarIcon: tab('person-outline') }} />
    </Tabs>
  );
}
