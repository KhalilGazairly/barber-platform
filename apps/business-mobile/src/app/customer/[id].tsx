import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { PERMISSIONS } from '@barber/shared-types';
import { Button, Card, ErrorView, Loading, Row, Screen, Section, Text, formatDate, formatMoney, formatNumber, useI18n } from '@barber/mobile-core';
import { api } from '../../lib/api';
import { useSession } from '../../lib/session';

export default function CustomerDetails() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t, lang } = useI18n();
  const s = useSession();
  const q = useQuery({ queryKey: ['customer', id], queryFn: () => api.customers.get(id) });
  const loyalty = useQuery({ queryKey: ['customer', id, 'loyalty'], queryFn: () => api.customers.loyalty(id), retry: false });
  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorView error={q.error} onRetry={q.refetch} />;
  const c = q.data;
  return (
    <Screen>
      <Stack.Screen options={{ title: c.full_name }} />
      <Card>
        <Text variant="title">{c.full_name}</Text>
        <Text muted>{c.phone_normalized}</Text>
      </Card>
      <Section title="">
        <Row style={{ justifyContent: 'space-between' }}><Text>{t('cust.visits')}</Text><Text bold>{formatNumber(c.stats.visit_count, lang)}</Text></Row>
        <Row style={{ justifyContent: 'space-between' }}><Text>{t('cust.spent')}</Text><Text bold>{formatMoney(c.stats.total_spent, lang)}</Text></Row>
        {c.stats.last_visit_at ? <Row style={{ justifyContent: 'space-between' }}><Text>{t('cust.lastVisit')}</Text><Text bold>{formatDate(c.stats.last_visit_at, lang)}</Text></Row> : null}
        {loyalty.data ? <Row style={{ justifyContent: 'space-between' }}><Text>{t('cust.points')}</Text><Text bold>{formatNumber(loyalty.data.balance, lang)}</Text></Row> : null}
      </Section>
      {s.can(PERMISSIONS.POS_MANAGE) ? <Button title={t('cust.newSale')} onPress={() => router.push({ pathname: '/invoice/new', params: { customer_id: c.id, customer_name: c.full_name } })} /> : null}
    </Screen>
  );
}
