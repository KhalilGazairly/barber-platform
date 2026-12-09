import { ScrollView, View } from 'react-native';
import { router } from 'expo-router';
import {
  Avatar, Card, ErrorView, IconTile, Loading, PressableScale, Row, Screen, Section, Text, formatMoney, useI18n, useTheme,
} from '@barber/mobile-core';
import { serviceIcon, serviceName, useSalonProfile, useServices, useStaff } from '../../lib/use-salon';
import { minutes } from '../../components/visit';

export default function Explore() {
  const { t, lang } = useI18n();
  const theme = useTheme();
  const salon = useSalonProfile();
  const services = useServices();
  const staff = useStaff();
  if (salon.isLoading || services.isLoading || staff.isLoading) return <Loading />;
  if (salon.error || services.error) return <ErrorView error={salon.error ?? services.error} onRetry={() => { void salon.refetch(); void services.refetch(); }} />;

  return (
    <Screen>
      {salon.data?.description ? <Text muted>{salon.data.description}</Text> : null}
      {staff.data?.length ? (
        <Section title={t('home.barbers')}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: theme.spacing.md, paddingVertical: 4 }}>
            {staff.data.map((b) => (
              <PressableScale key={b.id} accessibilityRole="button" accessibilityLabel={t('home.withBarber', { name: b.display_name })}
                onPress={() => router.push({ pathname: '/book', params: { staff: b.id } })}
                style={{ width: 132, padding: theme.spacing.md, gap: theme.spacing.sm, alignItems: 'center', backgroundColor: theme.colors.surface, borderRadius: theme.radius.lg, borderWidth: 1, borderColor: theme.colors.border }}>
                <Avatar name={b.display_name} uri={b.photo_url} size={72} />
                <Text bold numberOfLines={1}>{b.display_name}</Text>
                {b.title ? <Text variant="caption" muted numberOfLines={1}>{b.title}</Text> : null}
                <Text variant="caption" color={theme.colors.primary}>{t('home.withBarber', { name: '' }).trim()}</Text>
              </PressableScale>
            ))}
          </ScrollView>
        </Section>
      ) : null}
      <Section title={t('book.services')}>
        {services.data?.map((s) => (
          <Card key={s.id}>
            <Row style={{ gap: theme.spacing.md }}>
              <IconTile name={serviceIcon(s)} />
              <View style={{ flex: 1 }}>
                <Text bold>{serviceName(s, lang)}</Text>
                <Text variant="caption" muted>{minutes(s.duration_minutes, lang, t)}</Text>
              </View>
              <Text bold>{formatMoney(s.price, lang)}</Text>
            </Row>
          </Card>
        ))}
      </Section>
      <Section title={t('book.branch')}>
        {salon.data?.branches.map((b) => (
          <Card key={b.id}>
            <Row style={{ gap: theme.spacing.md }}>
              <IconTile name="location-outline" tone="oxblood" />
              <View style={{ flex: 1 }}>
                <Text bold>{b.name}</Text>
                <Text variant="caption" muted>{[b.address_line, b.city].filter(Boolean).join('، ')}</Text>
              </View>
            </Row>
          </Card>
        ))}
      </Section>
    </Screen>
  );
}
