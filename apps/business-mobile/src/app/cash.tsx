import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CashClosing } from '@barber/api-client';
import { PERMISSIONS } from '@barber/shared-types';
import {
  Button, Card, Choice, ErrorView, Input, Loading, Row, Screen, Section, Text, cairoDate, confirmAction, errorMessage, formatDate, formatMoney, formatNumber, formatTime,
  haptic, notify, useI18n, useTheme,
} from '@barber/mobile-core';
import { router } from 'expo-router';
import { api } from '../lib/api';
import { useSession } from '../lib/session';
import { newKey } from '../lib/use-catalog';
import { asciiDigits } from '../components/setup-ui';

const amountOk = (v: string) => /^\d+(\.\d{1,2})?$/.test(v);

function Line({ label, value, bold, color, testID }: { label: string; value: string; bold?: boolean; color?: string; testID?: string }) {
  return (
    <Row style={{ justifyContent: 'space-between' }}>
      <Text bold={bold}>{label}</Text>
      <Text bold={bold} color={color} testID={testID}>{value}</Text>
    </Row>
  );
}

/** Difference label and colour: short (red), over (amber) or matches (green). */
function useDiff() {
  const { t } = useI18n();
  const theme = useTheme();
  return (diff: number) => diff < 0 ? { label: t('cash.short'), color: theme.colors.danger } : diff > 0 ? { label: t('cash.over'), color: theme.colors.warning } : { label: t('cash.match'), color: theme.colors.success };
}

/**
 * Day close for the selected branch: expected cash in the drawer from the
 * day's activity, the counted cash and the float kept for tomorrow.
 */
export default function CashClose() {
  const { t, lang } = useI18n();
  const theme = useTheme();
  const s = useSession();
  const qc = useQueryClient();
  const diffOf = useDiff();
  const [day, setDay] = useState<'today' | 'yesterday'>('today');
  const date = cairoDate(day === 'today' ? 0 : -1);
  const branch_id = s.branchId ?? undefined;
  const q = useQuery({ queryKey: ['cash', 'day', branch_id, date], queryFn: () => api.cash.day({ branch_id, date }) });
  const history = useQuery({ queryKey: ['cash', 'list', branch_id], queryFn: () => api.cash.list({ branch_id }) });

  const [counted, setCounted] = useState('');
  const [keep, setKeep] = useState('');
  const [opening, setOpening] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [key, setKey] = useState(() => newKey('close'));
  // After reopening a day, start from the float that was entered for it.
  const reopenedOpening = history.data?.find((c) => c.business_date === date && c.voided_at)?.opening_float;
  useEffect(() => {
    setCounted(''); setError(null); setKeep(q.data ? q.data.opening_float : '');
    setOpening(reopenedOpening ? String(Number(reopenedOpening)) : '');
  }, [date, q.data?.opening_float, reopenedOpening]); // eslint-disable-line react-hooks/exhaustive-deps

  const refresh = () => void qc.invalidateQueries({ queryKey: ['cash'] });
  const close = useMutation({
    mutationFn: (b: { counted_cash: string; float_kept: string; opening_float?: string }) =>
      api.cash.close({ branch_id, business_date: date, ...b, notes: notes.trim() || undefined, idempotency_key: key }),
    onSuccess: () => { haptic.success(); setKey(newKey('close')); setNotes(''); refresh(); },
    onError: (e) => setError(errorMessage(e, t)),
  });

  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorView error={q.error} onRetry={q.refetch} />;
  const d = q.data;
  const money = (v: string | number) => formatMoney(v, lang);
  const firstEver = history.data !== undefined && !history.data.some((c) => !c.voided_at);
  const c = asciiDigits(counted);
  const k = asciiDigits(keep || '0');
  const o = asciiDigits(opening || '0');
  const expected = Number(d.expected_cash) + (firstEver && amountOk(o) ? Number(o) - Number(d.opening_float) : 0);
  const diff = amountOk(c) ? Math.round((Number(c) - expected) * 100) / 100 : null;
  const others = Object.entries(d.collected).filter(([m, v]) => m !== 'cash' && Number(v) > 0);

  const submit = async () => {
    setError(null);
    if (!amountOk(c) || !amountOk(k) || Number(k) > Number(c) || (firstEver && opening && !amountOk(o))) return setError(t('cash.invalid'));
    const ok = await confirmAction(t('cash.close'), t('cash.confirm', { date: formatDate(`${date}T12:00:00Z`, lang), expected: money(expected), counted: money(c) }), { ok: t('common.confirm'), cancel: t('common.cancel') });
    if (ok) close.mutate({ counted_cash: c, float_kept: k, ...(firstEver && opening ? { opening_float: o } : {}) });
  };

  return (
    <Screen>
      <Choice options={[{ value: 'today', label: t('rep.today') }, { value: 'yesterday', label: t('rep.yesterday') }]} value={day} onChange={setDay} />
      <Text variant="caption" muted style={{ textAlign: 'center' }}>{formatDate(`${date}T12:00:00Z`, lang)}</Text>

      {d.closing ? <Closed c={d.closing} changed={d.changed_since_close} expectedNow={d.expected_cash} onChanged={refresh} /> : (
        <>
          <Card>
            <Line label={t('cash.opening')} value={money(firstEver && opening && amountOk(o) ? o : d.opening_float)} />
            <Line label={`+ ${t('cash.in')}`} value={money(d.cash_in)} testID="cash-in" />
            {Number(d.cash_refunds) > 0 ? <Line label={`− ${t('cash.refunds')}`} value={money(d.cash_refunds)} /> : null}
            {Number(d.cash_expenses) > 0 ? <Line label={`− ${t('cash.expenses')}`} value={money(d.cash_expenses)} /> : null}
            {Number(d.cash_payouts) > 0 ? <Line label={`− ${t('cash.payouts')}`} value={money(d.cash_payouts)} /> : null}
            <Line bold label={`= ${t('cash.expected')}`} value={money(expected)} testID="cash-expected" />
            {s.can(PERMISSIONS.EXPENSES_MANAGE) ? <Button variant="ghost" title={`+ ${t('exp.add')}`} onPress={() => router.push('/expenses')} testID="cash-add-expense" /> : null}
          </Card>
          <Card>
            <Line label={t('cash.sales')} value={`${money(d.sales.total)} · ${t('rep.invoices', { n: formatNumber(d.sales.invoices, lang) })}`} />
            {others.map(([m, v]) => <Line key={m} label={t(`pay.${m}`)} value={money(v)} />)}
            {d.open_invoices.count ? <Text color={theme.colors.warning}>⚠ {t('cash.openInvoices', { n: d.open_invoices.count, amount: money(d.open_invoices.balance_due) })}</Text> : null}
            {d.drafts ? <Text color={theme.colors.warning}>⚠ {t('cash.drafts', { n: d.drafts })}</Text> : null}
          </Card>

          {s.can(PERMISSIONS.CASH_CLOSE) ? (
            <Card>
              {firstEver ? (
                <>
                  <Text variant="caption" muted>{t('cash.firstDay')}</Text>
                  <Input label={t('cash.opening')} value={opening} onChangeText={setOpening} keyboardType="decimal-pad" testID="cash-opening" />
                </>
              ) : null}
              <Input label={t('cash.counted')} value={counted} onChangeText={setCounted} keyboardType="decimal-pad" testID="cash-counted" />
              {diff !== null ? (
                <Line bold label={`${t('cash.difference')} · ${diffOf(diff).label}`} value={money(Math.abs(diff))} color={diffOf(diff).color} testID="cash-diff" />
              ) : null}
              <Input label={t('cash.keep')} value={keep} onChangeText={setKeep} keyboardType="decimal-pad" testID="cash-keep" />
              {amountOk(c) && amountOk(k) && Number(k) <= Number(c) ? <Line label={t('cash.deposit')} value={money(Number(c) - Number(k))} /> : null}
              <Input label={t('cash.notes')} value={notes} onChangeText={setNotes} testID="cash-notes" />
              {error ? <Text color={theme.colors.danger}>{error}</Text> : null}
              <Button title={t('cash.close')} onPress={() => void submit()} loading={close.isPending} disabled={!counted} testID="cash-close" />
            </Card>
          ) : null}
        </>
      )}

      {history.data?.length ? (
        <Section title={t('cash.history')}>
          {history.data.slice(0, 14).map((h) => {
            const df = Number(h.difference);
            return (
              <Card key={h.id}>
                <Row style={{ justifyContent: 'space-between' }}>
                  <Text bold muted={!!h.voided_at}>{formatDate(`${h.business_date}T12:00:00Z`, lang, { weekday: 'short', day: 'numeric', month: 'short' })}</Text>
                  {h.voided_at ? <Text variant="caption" muted>{t('cash.voided')}</Text> : <Text bold color={diffOf(df).color}>{df === 0 ? t('cash.match') : `${diffOf(df).label} ${money(Math.abs(df))}`}</Text>}
                </Row>
                <Text variant="caption" muted>{t('cash.counted')}: {money(h.counted_cash)} · {t('cash.deposit')}: {money(h.deposited)}</Text>
                {h.voided_at && h.void_reason ? <Text variant="caption" muted>{h.void_reason}</Text> : null}
              </Card>
            );
          })}
        </Section>
      ) : null}
    </Screen>
  );
}

function Closed({ c, changed, expectedNow, onChanged }: { c: CashClosing; changed: boolean; expectedNow: string; onChanged: () => void }) {
  const { t, lang } = useI18n();
  const theme = useTheme();
  const s = useSession();
  const diffOf = useDiff();
  const [reason, setReason] = useState('');
  const [open, setOpen] = useState(false);
  const v = useMutation({ mutationFn: () => api.cash.void(c.id, reason.trim()), onSuccess: () => { setOpen(false); setReason(''); onChanged(); }, onError: (e) => notify(errorMessage(e, t)) });
  const money = (x: string | number) => formatMoney(x, lang);
  const df = Number(c.difference);
  return (
    <>
      <Card>
        <Text bold color={theme.colors.success} testID="cash-closed">{t('cash.closed')} ✓</Text>
        <Text variant="caption" muted>{t('cash.closedBy', { name: c.closed_by_name ?? '—', time: formatTime(c.closed_at, lang) })}</Text>
        <Line label={t('cash.opening')} value={money(c.opening_float)} />
        <Line label={t('cash.expected')} value={money(c.expected_cash)} />
        <Line label={t('cash.counted')} value={money(c.counted_cash)} />
        <Line bold label={`${t('cash.difference')} · ${diffOf(df).label}`} value={money(Math.abs(df))} color={diffOf(df).color} testID="closed-diff" />
        <Line label={t('cash.keep')} value={money(c.float_kept)} />
        <Line bold label={t('cash.deposit')} value={money(c.deposited)} />
        {c.notes ? <Text variant="caption" muted>{c.notes}</Text> : null}
      </Card>
      {changed ? <Text color={theme.colors.warning} testID="cash-changed">⚠ {t('cash.changed', { amount: money(expectedNow) })}</Text> : null}
      {s.can(PERMISSIONS.CASH_REOPEN) ? (
        !open ? <Button variant="ghost" title={t('cash.reopen')} onPress={() => setOpen(true)} testID="cash-reopen" /> : (
          <Card>
            <Input label={t('cash.reopenReason')} value={reason} onChangeText={setReason} testID="cash-reopen-reason" />
            <View style={{ gap: 8 }}>
              <Button variant="danger" title={t('cash.reopen')} disabled={reason.trim().length < 3} loading={v.isPending} onPress={() => v.mutate()} testID="cash-reopen-confirm" />
            </View>
          </Card>
        )
      ) : null}
    </>
  );
}
