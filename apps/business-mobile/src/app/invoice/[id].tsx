import { useEffect, useState } from 'react';
import { Alert } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Invoice, PaymentMethod } from '@barber/api-client';
import { PERMISSIONS } from '@barber/shared-types';
import { Button, Card, Chip, ErrorView, Input, Loading, Row, Screen, Section, StatusBadge, Text, errorMessage, formatMoney, formatTime, useI18n } from '@barber/mobile-core';
import { api } from '../../lib/api';
import { useSession } from '../../lib/session';
import { newKey } from '../../lib/use-catalog';
import { RefundPanel } from '../../components/refund-panel';

const METHODS: PaymentMethod[] = ['cash', 'card', 'mobile_wallet', 'bank_transfer'];

function Line({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return <Row style={{ justifyContent: 'space-between' }}><Text bold={bold}>{label}</Text><Text bold={bold}>{value}</Text></Row>;
}

/**
 * Checkout: draft → issue → one or more payments (split / partial).
 * Each payment carries an idempotency key that is kept until it succeeds, so a
 * retry after a network error can never charge twice.
 */
export default function InvoiceScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t, lang } = useI18n();
  const s = useSession();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['invoice', id], queryFn: () => api.pos.get(id) });
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const [payKey, setPayKey] = useState(() => newKey('pay'));
  const [code, setCode] = useState('');
  const [voidReason, setVoidReason] = useState('');

  useEffect(() => { if (q.data) setAmount(Number(q.data.balance_due) > 0 ? q.data.balance_due : ''); }, [q.data?.balance_due]); // eslint-disable-line react-hooks/exhaustive-deps

  const updated = (inv: Invoice) => {
    qc.setQueryData(['invoice', id], inv);
    void qc.invalidateQueries({ queryKey: ['invoices'] });
    void qc.invalidateQueries({ queryKey: ['dashboard'] });
  };
  const onError = (e: unknown) => Alert.alert(errorMessage(e, t));
  const issue = useMutation({ mutationFn: () => api.pos.issue(id), onSuccess: updated, onError });
  const reward = useMutation({ mutationFn: () => api.pos.applyReward(id, code.trim().toUpperCase()), onSuccess: (inv) => { setCode(''); updated(inv); }, onError });
  const remove = useMutation({ mutationFn: (itemId: string) => api.pos.removeItem(id, itemId), onSuccess: updated, onError });
  const pay = useMutation({
    mutationFn: () => api.pos.pay(id, { method, amount, reference: reference.trim() || undefined, idempotency_key: payKey }),
    onSuccess: (r) => { setPayKey(newKey('pay')); setReference(''); updated(r.invoice); },
    onError,
  });
  const voidInv = useMutation({ mutationFn: () => api.pos.void(id, voidReason.trim()), onSuccess: updated, onError });

  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorView error={q.error} onRetry={q.refetch} />;
  const inv = q.data;
  const canManage = s.can(PERMISSIONS.POS_MANAGE);
  const payable = ['issued', 'partially_paid'].includes(inv.status);
  const amountOk = Number(amount) > 0 && Number(amount) <= Number(inv.balance_due) + 1e-9;

  return (
    <Screen>
      <Row style={{ justifyContent: 'space-between' }}>
        <Text variant="title">{inv.invoice_number ?? t('status.draft')}</Text>
        <StatusBadge status={inv.status} />
      </Row>
      <Text muted>{inv.customer?.full_name ?? t('inv.walkIn')}</Text>

      <Section title={t('inv.items')}>
        {inv.items.map((i) => (
          <Card key={i.id} onPress={inv.status === 'draft' && canManage ? () => Alert.alert(t('inv.remove'), (lang === 'en' && i.description_en) || i.description_ar, [
            { text: t('common.back'), style: 'cancel' }, { text: t('inv.remove'), style: 'destructive', onPress: () => remove.mutate(i.id) },
          ]) : undefined}>
            <Line label={`${(lang === 'en' && i.description_en) || i.description_ar}${Number(i.quantity) !== 1 ? ` × ${Number(i.quantity)}` : ''}`} value={formatMoney(i.line_total, lang)} />
            {Number(i.discount_amount) > 0 ? <Text muted variant="caption">{t('inv.discount')}: {formatMoney(i.discount_amount, lang)}</Text> : null}
          </Card>
        ))}
      </Section>

      <Card>
        <Line label={t('inv.subtotal')} value={formatMoney(inv.subtotal, lang)} />
        {Number(inv.discount_total) > 0 ? <Line label={t('inv.discount')} value={`− ${formatMoney(inv.discount_total, lang)}`} /> : null}
        {Number(inv.tax_total) > 0 ? <Line label={t('inv.tax')} value={formatMoney(inv.tax_total, lang)} /> : null}
        <Line bold label={t('inv.total')} value={formatMoney(inv.total, lang)} />
        <Line label={t('inv.paid')} value={formatMoney(inv.amount_paid, lang)} />
        <Line bold label={t('inv.balance')} value={formatMoney(inv.balance_due, lang)} />
        {Number(inv.amount_refunded) > 0 ? <Line label={t('rf.refunded')} value={`− ${formatMoney(inv.amount_refunded, lang)}`} /> : null}
      </Card>

      {inv.status === 'draft' && canManage ? (
        <>
          {inv.customer_id ? (
            <Row style={{ alignItems: 'flex-end' }}>
              <Input label={t('inv.reward')} value={code} onChangeText={setCode} autoCapitalize="characters" maxLength={12} style={{ minWidth: 160 }} />
              <Button variant="secondary" title={t('inv.applyReward')} disabled={code.trim().length < 4} loading={reward.isPending} onPress={() => reward.mutate()} />
            </Row>
          ) : null}
          <Button title={t('inv.issue')} disabled={!inv.items.length} loading={issue.isPending} onPress={() => issue.mutate()} testID="issue" />
        </>
      ) : null}

      {payable && canManage ? (
        <Section title={t('inv.pay')}>
          <Row wrap>{METHODS.map((m) => <Chip key={m} label={t(`pay.${m}`)} selected={m === method} onPress={() => setMethod(m)} />)}</Row>
          <Input label={t('inv.amount')} value={amount} onChangeText={(v) => setAmount(v.replace(/[^\d.]/g, ''))} keyboardType="decimal-pad" testID="amount" />
          {method !== 'cash' ? <Input label={t('inv.reference')} value={reference} onChangeText={setReference} /> : null}
          <Button title={`${t('inv.pay')} · ${amountOk ? formatMoney(amount, lang) : ''}`} disabled={!amountOk} loading={pay.isPending} onPress={() => pay.mutate()} testID="pay" />
        </Section>
      ) : null}

      {inv.payments.length ? (
        <Section title={t('inv.payments')}>
          {inv.payments.map((p) => <Line key={p.id} label={`${t(`pay.${p.method}`)} · ${formatTime(p.received_at, lang)}`} value={formatMoney(p.amount, lang)} />)}
        </Section>
      ) : null}

      <RefundPanel inv={inv} canRefund={s.can(PERMISSIONS.POS_REFUND)} onDone={(x) => { updated(x); void qc.invalidateQueries({ queryKey: ['commissions'] }); void qc.invalidateQueries({ queryKey: ['cash'] }); }} />

      {['draft', 'issued'].includes(inv.status) && s.can(PERMISSIONS.POS_VOID) ? (
        <Section title={t('inv.void')}>
          <Input label={t('inv.voidReason')} value={voidReason} onChangeText={setVoidReason} />
          <Button variant="danger" title={t('inv.void')} disabled={voidReason.trim().length < 3} loading={voidInv.isPending} onPress={() => voidInv.mutate()} />
        </Section>
      ) : null}
    </Screen>
  );
}
