import { useState } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { Avatar, Card, EmptyState, ErrorView, Loading, Row, Screen, Section, Text, formatMoney, useI18n, useTheme } from '@barber/mobile-core';
import { api } from '../../lib/api';
import { useSession } from '../../lib/session';
import { period, type PeriodKey } from '../../lib/periods';
import { PeriodPicker, TotalsCard, periodLabel } from '../../components/payouts-ui';

/** Commission due per barber for a period; tap a barber to see the ledger and pay. */
export default function Payouts() {
  const { t, lang } = useI18n();
  const theme = useTheme();
  const s = useSession();
  const [key, setKey] = useState<PeriodKey>('this_month');
  const p = period(key);
  const q = useQuery({ queryKey: ['commissions', 'summary', s.membership?.salon_id, s.branchId, p.from, p.to], queryFn: () => api.commissions.summary(p) });
  const rows = (q.data?.staff ?? []).filter((r) => Number(r.totals.net) !== 0 || Number(r.totals.paid_out) !== 0 || r.services > 0);
  return (
    <Screen>
      <PeriodPicker value={key} onChange={setKey} />
      <Text variant="caption" muted style={{ textAlign: 'center' }}>{periodLabel(p, lang, t)}</Text>
      {q.isLoading ? <Loading /> : q.error ? <ErrorView error={q.error} onRetry={q.refetch} /> : (
        <>
          <TotalsCard totals={q.data!.totals} />
          {rows.length === 0 ? <EmptyState icon="cash-outline" title={t('po.empty')} body={t('po.emptyBody')} /> : (
            <Section title={t('po.ledger')}>
              {rows.map((r) => (
                <Card key={r.staff.id} onPress={() => router.push({ pathname: '/payouts/[id]', params: { id: r.staff.id, period: key } })}>
                  <Row style={{ gap: 12 }}>
                    <Avatar name={r.staff.display_name} uri={r.staff.photo_url} size={44} />
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text bold testID={`po-staff-${r.staff.display_name}`}>{r.staff.display_name}</Text>
                      <Text variant="caption" muted>{t('po.services', { n: r.services })} · {t('po.net')} {formatMoney(r.totals.net, lang)}</Text>
                    </View>
                    <View style={{ alignItems: 'flex-end' }}>
                      <Text variant="caption" muted>{t('po.unpaid')}</Text>
                      <Text bold color={Number(r.totals.unpaid) > 0 ? theme.colors.warning : theme.colors.success}>{formatMoney(r.totals.unpaid, lang)}</Text>
                    </View>
                  </Row>
                </Card>
              ))}
            </Section>
          )}
        </>
      )}
    </Screen>
  );
}
