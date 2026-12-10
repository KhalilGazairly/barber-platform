import { useState } from 'react';
import { View } from 'react-native';
import { useMutation } from '@tanstack/react-query';
import type { Invoice, PaymentMethod } from '@barber/api-client';
import { Button, Card, Choice, Input, Row, Section, Text, confirmAction, errorMessage, formatMoney, formatTime, haptic, notify, useI18n, useTheme } from '@barber/mobile-core';
import { api } from '../lib/api';
import { newKey } from '../lib/use-catalog';
import { asciiDigits } from './setup-ui';

const METHODS: PaymentMethod[] = ['cash', 'card', 'mobile_wallet', 'bank_transfer'];
const REFUNDABLE = ['partially_paid', 'paid', 'partially_refunded'];

/** Refund (full or partial) of a paid invoice, plus the refunds already made. */
export function RefundPanel({ inv, canRefund, onDone }: { inv: Invoice; canRefund: boolean; onDone: (inv: Invoice) => void }) {
  const { t, lang } = useI18n();
  const theme = useTheme();
  const refundable = Number(inv.refundable);
  const lastMethod = inv.payments.at(-1)?.method ?? 'cash';
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState(inv.refundable);
  const [method, setMethod] = useState<PaymentMethod>(lastMethod);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  // Kept until the refund succeeds, so a retry after a network error never refunds twice.
  const [key, setKey] = useState(() => newKey('refund'));
  const clean = asciiDigits(amount);
  const ok = /^\d+(\.\d{1,2})?$/.test(clean) && Number(clean) > 0 && Number(clean) <= refundable + 1e-9 && reason.trim().length >= 3;

  const m = useMutation({
    mutationFn: () => api.pos.refund(inv.id, { amount: clean, method, reason: reason.trim(), idempotency_key: key }),
    onSuccess: (r) => {
      haptic.success(); setKey(newKey('refund')); setOpen(false); setReason(''); setAmount(r.invoice.refundable);
      onDone(r.invoice); notify(t('rf.done'));
    },
    onError: (e) => setError(errorMessage(e, t)),
  });
  const submit = async () => {
    setError(null);
    if (!ok) return setError(t('rf.invalid'));
    const money = formatMoney(clean, lang);
    if (await confirmAction(t('rf.submit', { amount: money }), t('rf.confirm', { amount: money, method: t(`pay.${method}`) }), { ok: t('common.confirm'), cancel: t('common.cancel') })) m.mutate();
  };

  return (
    <>
      {canRefund && REFUNDABLE.includes(inv.status) && refundable > 0 ? (
        !open ? <Button variant="secondary" title={t('rf.open')} onPress={() => { setAmount(inv.refundable); setMethod(lastMethod); setOpen(true); }} testID="refund-open" /> : (
          <Section title={t('rf.title')}>
            <Card>
              <Input label={t('rf.amount')} value={amount} onChangeText={setAmount} keyboardType="decimal-pad" testID="refund-amount" />
              <Text variant="caption" muted>{t('rf.max', { amount: formatMoney(inv.refundable, lang) })}</Text>
              <Text variant="caption" muted>{t('rf.method')}</Text>
              <Choice options={METHODS.map((x) => ({ value: x, label: t(`pay.${x}`) }))} value={method} onChange={setMethod} />
              <Input label={t('rf.reason')} value={reason} onChangeText={setReason} testID="refund-reason" />
              {error ? <Text color={theme.colors.danger}>{error}</Text> : null}
              <Row>
                <View style={{ flex: 1 }}><Button variant="ghost" title={t('common.cancel')} onPress={() => setOpen(false)} /></View>
                <View style={{ flex: 2 }}>
                  <Button variant="danger" title={t('rf.submit', { amount: ok ? formatMoney(clean, lang) : '' })} loading={m.isPending} onPress={() => void submit()} testID="refund-submit" />
                </View>
              </Row>
            </Card>
          </Section>
        )
      ) : null}
      {inv.refunds.length ? (
        <Section title={t('rf.list')}>
          {inv.refunds.map((r) => (
            <Card key={r.id}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Text>{t(`pay.${r.method}`)} · {formatTime(r.refunded_at, lang)}</Text>
                <Text bold color={theme.colors.danger}>− {formatMoney(r.amount, lang)}</Text>
              </Row>
              <Text variant="caption" muted>{r.reason}</Text>
            </Card>
          ))}
        </Section>
      ) : null}
    </>
  );
}
