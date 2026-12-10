import type { ColorValue } from 'react-native';
import { Redirect, Tabs } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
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
  if (!s.salonId) return <Redirect href="/salons" />;
  if (!s.signedIn) return <Redirect href="/login" />;
  return (
    <Tabs screenOptions={{ ...header, tabBarActiveTintColor: theme.colors.primary, tabBarInactiveTintColor: theme.colors.textMuted, tabBarLabelStyle: { ...font('medium'), fontSize: 11, lineHeight: 16 },
      sceneStyle: { backgroundColor: theme.colors.background },
      // Cairo's Arabic glyphs are taller than the system font: give the label room under the icon.
      tabBarStyle: { height: 64 + insets.bottom, paddingTop: 2, paddingBottom: insets.bottom + 4, backgroundColor: palette.ink, borderTopColor: theme.colors.border } }}>
      <Tabs.Screen name="index" options={{
        title: t('tab.home'), headerTitle: '', tabBarIcon: tab('home-outline'),
        // the home hero is ink, so its header is too
        headerStyle: { backgroundColor: palette.ink }, headerShadowVisible: false, headerTintColor: palette.brass,
      }} />
      <Tabs.Screen name="explore" options={{ title: t('tab.explore'), tabBarIcon: tab('cut-outline') }} />
      <Tabs.Screen name="bookings" options={{ title: t('tab.bookings'), tabBarIcon: tab('calendar-outline') }} />
      <Tabs.Screen name="loyalty" options={{ title: t('tab.loyalty'), tabBarIcon: tab('gift-outline') }} />
      <Tabs.Screen name="profile" options={{ title: t('tab.profile'), tabBarIcon: tab('person-outline') }} />
    </Tabs>
  );
}
