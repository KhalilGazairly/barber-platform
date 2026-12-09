import { RefreshControl, ScrollView, View } from 'react-native';
import { router } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { PERMISSIONS } from '@barber/shared-types';
import { Button, Card, Empty, IconTile, ErrorView, Loading, Row, Section, Text, formatMoney, formatNumber, formatTime, useI18n, useTheme } from '@barber/mobile-core';
import { api } from '../../lib/api';
import { useSession } from '../../lib/session';

/** Shown to a new salon until it has a service and a barber. */
function SetupPrompt() {
  const { t } = useI18n();
  const s = useSession();
  const enabled = s.can(PERMISSIONS.SERVICES_MANAGE) && s.can(PERMISSIONS.STAFF_MANAGE);
  const salonId = s.membership?.salon_id;
  const services = useQuery({ queryKey: ['services', salonId, 'all'], queryFn: api.services.all, enabled });
  const staff = useQuery({ queryKey: ['staff', salonId, 'all'], queryFn: () => api.staff.list(), enabled });
  if (!enabled || !services.data || !staff.data) return null;
  if (services.data.some((x) => x.is_active) && staff.data.some((x) => x.status === 'active')) return null;
  return (
    <Card onPress={() => router.push('/setup')} selected>
      <Row style={{ gap: 12 }}>
        <IconTile name="construct-outline" tone="ink" />
        <View style={{ flex: 1 }}>
          <Text bold testID="setup-prompt">{t('setup.checklist')}</Text>
          <Text variant="caption" muted>{t('setup.entryHint')}</Text>
        </View>
      </Row>
    </Card>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <Card style={{ flex: 1, minWidth: 150 }}>
      <Text muted variant="caption">{label}</Text>
      <Text variant="headline">{value}</Text>
      {sub ? <Text muted variant="caption">{sub}</Text> : null}
    </Card>
  );
}

export default function Dashboard() {
  const { t, lang } = useI18n();
  const theme = useTheme();
  const s = useSession();
  const allowed = s.can(PERMISSIONS.REPORTS_READ);
  const q = useQuery({ queryKey: ['dashboard', s.branchId], queryFn: () => api.reports.dashboard({ branch_id: s.branchId! }), enabled: allowed, refetchInterval: 60_000 });

  const posButton = s.can(PERMISSIONS.POS_MANAGE) ? <Button title={t('inv.new')} onPress={() => router.push('/invoice/new')} testID="quick-sale" /> : null;
  if (!allowed) return <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }}><SetupPrompt />{posButton}<Empty text={t('dash.noAccess')} /></ScrollView>;
  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorView error={q.error} onRetry={q.refetch} />;
  const d = q.data;
  const sumCounts = (r: Record<string, number>) => Object.values(r).reduce((a, b) => a + b, 0);

  return (
    <ScrollView style={{ backgroundColor: theme.colors.background }} contentContainerStyle={{ padding: 16, gap: 12 }}
      refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => { void q.refetch(); }} />}>
      <SetupPrompt />
      {posButton}
      <Row wrap>
        <Stat label={t('dash.sales')} value={formatMoney(d.sales.total, lang)} sub={t('dash.invoices', { n: formatNumber(d.sales.invoices, lang) })} />
        <Stat label={t('dash.collected')} value={formatMoney(d.collected.net, lang)}
          sub={Object.entries(d.collected.by_method).map(([m, v]) => `${t(`pay.${m}`)} ${formatMoney(v, lang)}`).join(' · ')} />
      </Row>
      <Row wrap>
        <Stat label={t('dash.appointments')} value={formatNumber(sumCounts(d.appointments), lang)}
          sub={Object.entries(d.appointments).map(([k, v]) => `${t(`status.${k}`)} ${formatNumber(v, lang)}`).join(' · ')} />
        <Stat label={t('dash.queue')} value={formatNumber(sumCounts(d.queue), lang)} sub={`${t('dash.newCustomers')}: ${formatNumber(d.new_customers, lang)}`} />
      </Row>
      <Stat label={t('dash.avg')} value={formatMoney(d.sales.average_ticket, lang)} />
      {d.top_services.length ? (
        <Section title={t('dash.topServices')}>
          {d.top_services.map((x) => (
            <Row key={x.service_id} style={{ justifyContent: 'space-between' }}>
              <Text>{x.name} × {formatNumber(x.count, lang)}</Text>
              <Text bold>{formatMoney(x.revenue, lang)}</Text>
            </Row>
          ))}
        </Section>
      ) : null}
      {d.upcoming.length ? (
        <Section title={t('dash.upcoming')}>
          {d.upcoming.map((a) => (
            <Card key={a.id}>
              <Text bold>{formatTime(a.starts_at, lang)} · {a.customer_name}</Text>
              <Text muted>{a.staff_name}</Text>
            </Card>
          ))}
        </Section>
      ) : null}
    </ScrollView>
  );
}
