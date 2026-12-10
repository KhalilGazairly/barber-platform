import { View } from 'react-native';
import type { CommissionTotals } from '@barber/api-client';
import { Card, Choice, Row, Text, formatDate, formatMoney, useI18n, useTheme } from '@barber/mobile-core';
import type { PeriodKey } from '../lib/periods';

const LABELS: Record<PeriodKey, string> = { today: 'rep.today', yesterday: 'rep.yesterday', last_7: 'po.last7', this_month: 'po.thisMonth', last_month: 'po.lastMonth' };

export function PeriodPicker({ value, onChange, keys = ['this_month', 'last_month', 'last_7'] }: { value: PeriodKey; onChange: (k: PeriodKey) => void; keys?: PeriodKey[] }) {
  const { t } = useI18n();
  return <Choice<PeriodKey> options={keys.map((k) => ({ value: k, label: t(LABELS[k]) }))} value={value} onChange={onChange} />;
}

export function periodLabel(p: { from: string; to: string }, lang: 'ar' | 'en', t: (k: string, v?: Record<string, string | number>) => string) {
  const f = (d: string) => formatDate(`${d}T12:00:00Z`, lang, { day: 'numeric', month: 'short' });
  if (p.from === p.to) return formatDate(`${p.from}T12:00:00Z`, lang);
  return t('po.period', { from: f(p.from), to: f(p.to) });
}

/** Net / paid / due tiles. */
export function TotalsCard({ totals }: { totals: Pick<CommissionTotals, 'net' | 'paid_out' | 'unpaid'> }) {
  const { t, lang } = useI18n();
  const theme = useTheme();
  const tile = (label: string, value: string, color?: string, testID?: string) => (
    <View style={{ flex: 1, alignItems: 'center', gap: 4 }}>
      <Text variant="caption" muted>{label}</Text>
      <Text bold color={color} testID={testID}>{formatMoney(value, lang)}</Text>
    </View>
  );
  return (
    <Card>
      <Row>
        {tile(t('po.net'), totals.net, undefined, 'total-net')}
        {tile(t('po.paid'), totals.paid_out, theme.colors.success, 'total-paid')}
        {tile(t('po.unpaid'), totals.unpaid, Number(totals.unpaid) > 0 ? theme.colors.warning : undefined, 'total-unpaid')}
      </Row>
    </Card>
  );
}
