import type { ColorValue } from 'react-native';
import { Redirect, Tabs } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { PERMISSIONS } from '@barber/shared-types';
import { palette } from '@barber/design-system';
import { Loading, font, useHeaderOptions, useI18n, useTheme } from '@barber/mobile-core';
import { useSession } from '../../lib/session';

type Icon = keyof typeof Ionicons.glyphMap;
const tab = (icon: Icon) => ({ color, size }: { color: string | ColorValue; size: number }) => <Ionicons name={icon} color={color as string} size={size} />;

export default function TabsLayout() {
  const { t } = useI18n();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const header = useHeaderOptions();
  const s = useSession();
  if (!s.ready) return <Loading />;
  if (!s.user) return <Redirect href="/login" />;
  if (!s.membership || !s.branchId) return <Redirect href="/select" />;
  const hide = (p: boolean) => (p ? {} : { href: null });
  return (
    <Tabs screenOptions={{ ...header, tabBarActiveTintColor: theme.colors.primary, tabBarInactiveTintColor: theme.colors.textMuted, tabBarLabelStyle: { ...font('medium'), fontSize: 11, lineHeight: 16 },
      sceneStyle: { backgroundColor: theme.colors.background },
      // Cairo's Arabic glyphs are taller than the system font: give the label room under the icon.
      tabBarStyle: { height: 64 + insets.bottom, paddingTop: 2, paddingBottom: insets.bottom + 4, backgroundColor: palette.ink, borderTopColor: theme.colors.border } }}>
      <Tabs.Screen name="index" options={{ title: t('tab.dashboard'), headerTitle: s.membership.salon_name, tabBarIcon: tab('stats-chart-outline') }} />
      <Tabs.Screen name="appointments" options={{ title: t('tab.appointments'), tabBarIcon: tab('calendar-outline'),
        ...hide(s.can(PERMISSIONS.APPOINTMENTS_READ) || s.can(PERMISSIONS.APPOINTMENTS_READ_OWN)) }} />
      <Tabs.Screen name="queue" options={{ title: t('tab.queue'), tabBarIcon: tab('people-outline'), ...hide(s.can(PERMISSIONS.QUEUE_READ)) }} />
      <Tabs.Screen name="customers" options={{ title: t('tab.customers'), tabBarIcon: tab('person-outline'), ...hide(s.can(PERMISSIONS.CUSTOMERS_READ)) }} />
      <Tabs.Screen name="more" options={{ title: t('tab.more'), tabBarIcon: tab('menu-outline') }} />
    </Tabs>
  );
}
