import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useLocalSearchParams, useNavigation } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CommissionPayout, PaymentMethod } from '@barber/api-client';
import { PERMISSIONS } from '@barber/shared-types';
import {
  Button, Card, Choice, ErrorView, Input, Loading, Row, Screen, Section, Text, confirmAction, errorMessage, formatDate, formatMoney, haptic, notify, useI18n, useTheme,
} from '@barber/mobile-core';
import { api } from '../../lib/api';
import { useSession } from '../../lib/session';
import { newKey } from '../../lib/use-catalog';
import { useMe } from '../../lib/use-me';
import { period, type PeriodKey } from '../../lib/periods';
import { PeriodPicker, TotalsCard, periodLabel } from '../../components/payouts-ui';
import { StatusBadgeText } from '../../components/setup-ui';

const METHODS: PaymentMethod[] = ['cash', 'card', 'mobile_wallet', 'bank_transfer'];
const day = (iso: string, lang: 'ar' | 'en') => formatDate(iso.length === 10 ? `${iso}T12:00:00Z` : iso, lang, { day: 'numeric', month: 'short' });

/**
 * One barber's commission ledger. Owners/managers record payouts here; a barber
 * opens the same screen for their own staff id ("my commission"), read-only.
 */
export default function StaffPayout() {
  const { id, period: initial } = useLocalSearchParams<{ id: string; period?: PeriodKey }>();
  const { t, lang } = useI18n();
  const theme = useTheme();
  const nav = useNavigation();
  const s = useSession();
  const qc = useQueryClient();
  const [key, setKey] = useState<PeriodKey>(initial ?? 'this_month');
  const p = period(key);
  const canPay = s.can(PERMISSIONS.COMMISSIONS_PAYOUT);
  const q = useQuery({ queryKey: ['commissions', 'staff', id, p.from, p.to], queryFn: () => api.commissions.staff(id, p) });
  const history = useQuery({ queryKey: ['commissions', 'payouts', id], queryFn: () => api.commissions.payouts({ staff_id: id }) });

  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  // Kept until the payout succeeds, so a retry after a network error can never pay twice.
  const [payKey, setPayKey] = useState(() => newKey('payout'));

  const name = q.data?.staff.display_name;
  const me = useMe();
  const own = me.data?.my_staff_id === id && !s.can(PERMISSIONS.COMMISSIONS_READ);
  useEffect(() => { nav.setOptions({ title: own ? t('earn.title') : name ?? '' }); }, [nav, name, own, t]);

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['commissions'] });
  };
  const pay = useMutation({
    mutationFn: () => api.commissions.pay({
      staff_id: id, period_start: p.from, period_end: p.to, method,
      reference: reference.trim() || undefined, notes: notes.trim() || undefined, idempotency_key: payKey,
    }),
    onSuccess: () => { haptic.success(); setPayKey(newKey('payout')); setReference(''); setNotes(''); refresh(); notify(t('po.done')); },
    onError: (e) => notify(errorMessage(e, t)),
  });

  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorView error={q.error} onRetry={q.refetch} />;
  const d = q.data;
  const unpaid = Number(d.totals.unpaid);

  const confirmPay = async () => {
    const amount = formatMoney(d.totals.unpaid, lang);
    if (await confirmAction(t('po.payNow', { amount }), t('po.confirm', { amount, name: d.staff.display_name }), { ok: t('common.confirm'), cancel: t('common.cancel') })) pay.mutate();
  };

  return (
    <Screen>
      <PeriodPicker value={key} onChange={setKey} />
      <Text variant="caption" muted style={{ textAlign: 'center' }}>{periodLabel(p, lang, t)}</Text>
      <TotalsCard totals={d.totals} />

      {canPay && unpaid > 0 ? (
        <Card>
          <Text variant="caption" muted>{t('po.method')}</Text>
          <Choice options={METHODS.map((m) => ({ value: m, label: t(`pay.${m}`) }))} value={method} onChange={setMethod} />
          <Input label={t('po.reference')} value={reference} onChangeText={setReference} testID="po-reference" />
          <Input label={t('po.notes')} value={notes} onChangeText={setNotes} testID="po-notes" />
          <Button title={t('po.payNow', { amount: formatMoney(d.totals.unpaid, lang) })} onPress={() => void confirmPay()} loading={pay.isPending} testID="po-pay" />
        </Card>
      ) : null}

      <Section title={t('po.ledger')}>
        {d.transactions.length === 0 ? <Text muted>{t('po.empty')}</Text> : d.transactions.map((x) => (
          <Card key={x.id}>
            <Row style={{ gap: 8 }}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text bold>{(lang === 'en' && x.description_en) || x.description_ar}</Text>
                <Text variant="caption" muted>{[x.invoice_number, day(x.earned_at, lang)].filter(Boolean).join(' · ')}</Text>
              </View>
              <View style={{ alignItems: 'flex-end', gap: 4 }}>
                <Text bold color={x.type === 'reversal' ? theme.colors.danger : undefined}>{formatMoney(x.amount, lang)}</Text>
                {x.type === 'reversal' ? <StatusBadgeText label={t('po.reversal')} /> : x.payout_id ? <StatusBadgeText label={t('po.paidBadge')} tone="success" /> : null}
              </View>
            </Row>
          </Card>
        ))}
      </Section>

      {history.data && history.data.length > 0 ? (
        <Section title={t('po.history')}>
          {history.data.map((h) => <PayoutRow key={h.id} h={h} canVoid={canPay} onChanged={refresh} />)}
        </Section>
      ) : null}
    </Screen>
  );
}

function PayoutRow({ h, canVoid, onChanged }: { h: CommissionPayout; canVoid: boolean; onChanged: () => void }) {
  const { t, lang } = useI18n();
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const voided = h.status === 'voided';
  const v = useMutation({
    mutationFn: () => api.commissions.voidPayout(h.id, reason.trim()),
    onSuccess: () => { setOpen(false); onChanged(); },
    onError: (e) => notify(errorMessage(e, t)),
  });
  return (
    <Card onPress={canVoid && !voided ? () => setOpen(!open) : undefined}>
      <Row style={{ gap: 8 }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text bold muted={voided}>{formatMoney(h.total_amount, lang)} · {t(`pay.${h.method}`)}</Text>
          <Text variant="caption" muted>{day(h.paid_at, lang)} · {t('po.period', { from: day(h.period_start.slice(0, 10), lang), to: day(h.period_end.slice(0, 10), lang) })}</Text>
          {h.reference ? <Text variant="caption" muted>{h.reference}</Text> : null}
          {voided && h.void_reason ? <Text variant="caption" color={theme.colors.danger}>{h.void_reason}</Text> : null}
        </View>
        <StatusBadgeText label={voided ? t('po.voided') : t('po.paidBadge')} tone={voided ? 'muted' : 'success'} />
      </Row>
      {open ? (
        <View style={{ gap: 8 }}>
          <Input label={t('po.voidReason')} value={reason} onChangeText={setReason} testID="po-void-reason" />
          <Button title={t('po.void')} variant="ghost" disabled={reason.trim().length < 3} loading={v.isPending} onPress={() => v.mutate()} testID="po-void" />
        </View>
      ) : null}
    </Card>
  );
}
