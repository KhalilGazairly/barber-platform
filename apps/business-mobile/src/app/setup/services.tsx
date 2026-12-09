import { router } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { View } from 'react-native';
import { Button, Card, EmptyState, ErrorView, Loading, Row, Screen, Section, Text, formatMoney, useI18n } from '@barber/mobile-core';
import { StatusBadgeText } from '../../components/setup-ui';
import { api } from '../../lib/api';
import { useSession } from '../../lib/session';
import { svcName } from '../../lib/use-catalog';

/** All services (active and inactive) grouped by category. */
export default function Services() {
  const { t, lang } = useI18n();
  const s = useSession();
  const q = useQuery({ queryKey: ['services', s.membership?.salon_id, 'all'], queryFn: api.services.all });
  const add = <Button title={t('svc.new')} onPress={() => router.push('/setup/service/new')} testID="service-new" />;

  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorView error={q.error} onRetry={q.refetch} />;
  const rows = q.data ?? [];
  if (!rows.length) return <Screen><EmptyState icon="cut-outline" title={t('svc.empty')} body={t('svc.emptyBody')} action={add} /></Screen>;

  const groups = new Map<string, { title: string; items: typeof rows }>();
  for (const r of rows) {
    const k = r.category?.id ?? '';
    if (!groups.has(k)) groups.set(k, { title: r.category ? svcName(r.category, lang) : t('svc.noCategory'), items: [] });
    groups.get(k)!.items.push(r);
  }
  return (
    <Screen>
      {add}
      {[...groups.values()].map((g) => (
        <Section key={g.title} title={g.title}>
          {g.items.map((x) => (
            <Card key={x.id} onPress={() => router.push(`/setup/service/${x.id}`)}>
              <Row style={{ justifyContent: 'space-between' }}>
                <View style={{ flex: 1 }}>
                  <Text bold muted={!x.is_active}>{svcName(x, lang)}</Text>
                  <Text variant="caption" muted>{t('setup.minutesShort', { n: x.default_duration_minutes })}</Text>
                </View>
                <View style={{ alignItems: 'flex-end', gap: 4 }}>
                  <Text bold>{formatMoney(x.default_price, lang)}</Text>
                  {!x.is_active ? <StatusBadgeText label={t('setup.inactive')} /> : null}
                </View>
              </Row>
            </Card>
          ))}
        </Section>
      ))}
    </Screen>
  );
}
