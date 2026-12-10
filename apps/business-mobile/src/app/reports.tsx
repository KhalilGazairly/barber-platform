import { useState } from 'react';
import { View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { Avatar, Card, Choice, EmptyState, ErrorView, Loading, Row, Screen, Section, Text, formatDate, formatMoney, formatNumber, useI18n, useTheme } from '@barber/mobile-core';
import { api } from '../lib/api';
import { useSession } from '../lib/session';
import { period, type Period, type PeriodKey } from '../lib/periods';
import { PeriodPicker, periodLabel } from '../components/payouts-ui';

type Tab = 'sales' | 'staff' | 'services' | 'customers';
const KEYS: PeriodKey[] = ['today', 'yesterday', 'last_7', 'this_month', 'last_month'];

function Line({ label, value, bold, color, testID }: { label: string; value: string; bold?: boolean; color?: string; testID?: string }) {
  return (
    <Row style={{ justifyContent: 'space-between' }}>
      <Text bold={bold}>{label}</Text>
      <Text bold={bold} color={color} testID={testID}>{value}</Text>
    </Row>
  );
}

/** Horizontal bar, width relative to the largest value in its list. */
function Bar({ value, max }: { value: number; max: number }) {
  const theme = useTheme();
  const pct = max > 0 ? Math.max(2, Math.round((value / max) * 100)) : 0;
  return (
    <View style={{ height: 6, borderRadius: 3, backgroundColor: theme.colors.surfaceAlt, overflow: 'hidden' }}>
      <View style={{ width: `${pct}%`, height: 6, borderRadius: 3, backgroundColor: theme.colors.primary }} />
    </View>
  );
}

/** Sales, collections and profit; barber, service and customer reports. All figures from the API (Cairo business days). */
export default function Reports() {
  const { t, lang } = useI18n();
  const [key, setKey] = useState<PeriodKey>('today');
  const [tab, setTab] = useState<Tab>('sales');
  const p = period(key);
  return (
    <Screen>
      <PeriodPicker value={key} onChange={setKey} keys={KEYS} />
      <Text variant="caption" muted style={{ textAlign: 'center' }} testID="report-period">{periodLabel(p, lang, t)}</Text>
      <Choice<Tab>
        options={[{ value: 'sales', label: t('rep.sales') }, { value: 'staff', label: t('rep.staff') }, { value: 'services', label: t('rep.services') }, { value: 'customers', label: t('rep.customers') }]}
        value={tab} onChange={setTab}
      />
      {tab === 'sales' ? <Sales p={p} /> : tab === 'staff' ? <Staff p={p} /> : tab === 'services' ? <Services p={p} /> : <Customers p={p} />}
    </Screen>
  );
}

function useScope() {
  const s = useSession();
  return { salon: s.membership?.salon_id, branch_id: s.branchId ?? undefined };
}

function Sales({ p }: { p: Period }) {
  const { t, lang } = useI18n();
  const theme = useTheme();
  const sc = useScope();
  const q = useQuery({ queryKey: ['reports', 'sales', sc.salon, sc.branch_id, p.from, p.to], queryFn: () => api.reports.sales({ ...p, branch_id: sc.branch_id }) });
  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorView error={q.error} onRetry={q.refetch} />;
  const x = q.data.totals;
  const money = (v: string) => formatMoney(v, lang);
  const profit = Number(x.net_profit);
  const methods = (['cash', 'card', 'mobile_wallet', 'bank_transfer'] as const).filter((m) => Number(x[m]) > 0);
  const maxDay = Math.max(...q.data.days.map((d) => Number(d.sales)), 0);
  return (
    <>
      <Row>
        <Card style={{ flex: 1 }}>
          <Text variant="caption" muted>{t('rep.sales')}</Text>
          <Text variant="title" testID="rep-sales">{money(x.sales)}</Text>
          <Text variant="caption" muted>{t('rep.invoices', { n: formatNumber(Number(x.invoices), lang) })}</Text>
        </Card>
        <Card style={{ flex: 1 }}>
          <Text variant="caption" muted>{t('rep.profit')}</Text>
          <Text variant="title" color={profit < 0 ? theme.colors.danger : theme.colors.success} testID="rep-profit">{money(x.net_profit)}</Text>
          <Text variant="caption" muted>{t('rep.profitHint')}</Text>
        </Card>
      </Row>
      <Card>
        <Line label={t('rep.collected')} value={money(x.collected)} />
        <Line label={t('rep.refunds')} value={`− ${money(x.refunds)}`} testID="rep-refunds" />
        <Line bold label={t('rep.netCollected')} value={money(x.net_collected)} />
        <Line label={t('rep.expenses')} value={`− ${money(x.expenses)}`} />
        <Line label={t('rep.commissions')} value={`− ${money(x.commissions)}`} />
        <Line bold label={t('rep.profit')} value={money(x.net_profit)} color={profit < 0 ? theme.colors.danger : undefined} />
        {Number(x.discounts) > 0 ? <Line label={t('rep.discounts')} value={money(x.discounts)} /> : null}
        {Number(x.tax) > 0 ? <Line label={t('rep.tax')} value={money(x.tax)} /> : null}
      </Card>
      {methods.length ? (
        <Section title={t('rep.byMethod')}>
          <Card>
            {methods.map((m) => (
              <View key={m} style={{ gap: 4 }}>
                <Line label={t(`pay.${m}`)} value={money(x[m])} />
                <Bar value={Number(x[m])} max={Number(x.collected)} />
              </View>
            ))}
          </Card>
        </Section>
      ) : null}
      {q.data.days.length > 1 ? (
        <Section title={t('rep.byDay')}>
          <Card>
            {[...q.data.days].reverse().map((d) => (
              <View key={d.date} style={{ gap: 4 }}>
                <Line label={formatDate(`${d.date}T12:00:00Z`, lang, { weekday: 'short', day: 'numeric', month: 'short' })} value={money(d.sales)} />
                <Bar value={Number(d.sales)} max={maxDay} />
              </View>
            ))}
          </Card>
        </Section>
      ) : null}
    </>
  );
}

function Staff({ p }: { p: Period }) {
  const { t, lang } = useI18n();
  const sc = useScope();
  const q = useQuery({ queryKey: ['reports', 'staff', sc.salon, sc.branch_id, p.from, p.to], queryFn: () => api.reports.staff({ ...p, branch_id: sc.branch_id }) });
  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorView error={q.error} onRetry={q.refetch} />;
  const rows = [...q.data.staff].sort((a, b) => Number(b.revenue) - Number(a.revenue));
  const max = Math.max(...rows.map((r) => Number(r.revenue)), 0);
  if (!rows.some((r) => Number(r.revenue) > 0 || r.services > 0)) return <EmptyState icon="stats-chart-outline" title={t('rep.empty')} />;
  return (
    <>
      {rows.map((r) => (
        <Card key={r.staff_id}>
          <Row style={{ gap: 12 }}>
            <Avatar name={r.display_name} size={40} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text bold>{r.display_name}</Text>
              <Text variant="caption" muted>{t('rep.staffLine', { n: formatNumber(r.services, lang), commission: formatMoney(r.commission, lang) })}</Text>
              <Text variant="caption" muted>
                {[r.walk_ins_served ? t('rep.walkIns', { n: r.walk_ins_served }) : null, r.no_shows ? t('rep.noShows', { n: r.no_shows }) : null, r.average_rating ? `★ ${r.average_rating}` : null].filter(Boolean).join(' · ')}
              </Text>
            </View>
            <Text bold>{formatMoney(r.revenue, lang)}</Text>
          </Row>
          <Bar value={Number(r.revenue)} max={max} />
        </Card>
      ))}
    </>
  );
}

function Services({ p }: { p: Period }) {
  const { t, lang } = useI18n();
  const sc = useScope();
  const q = useQuery({ queryKey: ['reports', 'services', sc.salon, sc.branch_id, p.from, p.to], queryFn: () => api.reports.services({ ...p, branch_id: sc.branch_id }) });
  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorView error={q.error} onRetry={q.refetch} />;
  if (!q.data.services.length) return <EmptyState icon="cut-outline" title={t('rep.empty')} />;
  const max = Math.max(...q.data.services.map((r) => Number(r.revenue)), 0);
  return (
    <Card>
      {q.data.services.map((r) => (
        <View key={r.service_id} style={{ gap: 4 }}>
          <Row style={{ justifyContent: 'space-between' }}>
            <Text bold>{r.name}</Text>
            <Text bold>{formatMoney(r.revenue, lang)}</Text>
          </Row>
          <Text variant="caption" muted>{t('rep.serviceLine', { n: formatNumber(r.count, lang) })}</Text>
          <Bar value={Number(r.revenue)} max={max} />
        </View>
      ))}
    </Card>
  );
}

function Customers({ p }: { p: Period }) {
  const { t, lang } = useI18n();
  const sc = useScope();
  const q = useQuery({ queryKey: ['reports', 'customers', sc.salon, sc.branch_id, p.from, p.to], queryFn: () => api.reports.customers({ ...p, branch_id: sc.branch_id }) });
  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorView error={q.error} onRetry={q.refetch} />;
  const d = q.data;
  const tile = (label: string, n: number) => (
    <Card style={{ flex: 1, alignItems: 'center' }}>
      <Text variant="title">{formatNumber(n, lang)}</Text>
      <Text variant="caption" muted>{label}</Text>
    </Card>
  );
  return (
    <>
      <Row>{tile(t('rep.newCustomers'), d.new_customers)}{tile(t('rep.activeCustomers'), d.active_customers)}{tile(t('rep.returning'), d.returning_customers)}</Row>
      {d.top_customers.length ? (
        <Section title={t('rep.topCustomers')}>
          {d.top_customers.map((c) => (
            <Card key={c.customer_id}>
              <Row style={{ gap: 12 }}>
                <Avatar name={c.full_name} size={36} />
                <View style={{ flex: 1 }}>
                  <Text bold>{c.full_name}</Text>
                  <Text variant="caption" muted>{t('rep.visits', { n: formatNumber(c.visits, lang) })}</Text>
                </View>
                <Text bold>{formatMoney(c.spent, lang)}</Text>
              </Row>
            </Card>
          ))}
        </Section>
      ) : null}
    </>
  );
}
