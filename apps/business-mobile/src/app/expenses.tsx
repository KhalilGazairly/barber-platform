import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Expense, ExpenseCategory } from '@barber/api-client';
import { PERMISSIONS } from '@barber/shared-types';
import {
  Button, Card, Choice, ErrorView, Figure, IconName, IconTile, Input, Loading, Row, Screen, Section, SwitchRow, Text, cairoDate, confirmAction, errorMessage, formatDate, formatMoney, haptic, notify, useI18n, useTheme,
} from '@barber/mobile-core';
import { api } from '../lib/api';
import { useSession } from '../lib/session';
import { newKey, useBranches } from '../lib/use-catalog';
import { asciiDigits } from '../components/setup-ui';
import { PeriodPicker, periodLabel } from '../components/payouts-ui';
import { PeriodKey, period } from '../lib/periods';

const CATEGORIES: { value: ExpenseCategory; icon: IconName }[] = [
  { value: 'supplies', icon: 'cut-outline' },
  { value: 'rent', icon: 'home-outline' },
  { value: 'salaries', icon: 'people-outline' },
  { value: 'utilities', icon: 'flash-outline' },
  { value: 'maintenance', icon: 'construct-outline' },
  { value: 'marketing', icon: 'megaphone-outline' },
  { value: 'other', icon: 'ellipsis-horizontal' },
];
const iconOf = (c: string): IconName => CATEGORIES.find((x) => x.value === c)?.icon ?? 'receipt-outline';
const METHODS = ['cash', 'card', 'mobile_wallet', 'bank_transfer'] as const;
type Method = (typeof METHODS)[number];
const amountOk = (v: string) => /^\d+(\.\d{1,2})?$/.test(v) && Number(v) > 0;

/**
 * Salon spending. Owners and managers see everything and can void entries;
 * the front desk records what it pays from the drawer and sees its own entries.
 */
export default function Expenses() {
  const { t, lang } = useI18n();
  const s = useSession();
  const qc = useQueryClient();
  const canReadAll = s.can(PERMISSIONS.EXPENSES_READ);
  const canAdd = s.can(PERMISSIONS.EXPENSES_MANAGE);
  const [key, setKey] = useState<PeriodKey>('this_month');
  const [withVoided, setWithVoided] = useState(false);
  const [adding, setAdding] = useState(false);
  const p = period(key);
  const branch_id = s.branchId ?? undefined;
  const q = useQuery({
    queryKey: ['expenses', s.membership?.salon_id, branch_id, p.from, p.to, withVoided],
    queryFn: () => api.expenses.list({ from: p.from, to: p.to, branch_id, include_voided: withVoided ? 'true' : undefined, page_size: 100 }),
  });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['expenses'] });
    void qc.invalidateQueries({ queryKey: ['cash'] });
    void qc.invalidateQueries({ queryKey: ['reports'] });
  };

  const summary = q.data?.meta.summary as { total_amount: string; by_category: Record<string, string> } | undefined;
  const cats = Object.entries(summary?.by_category ?? {}).sort((a, b) => Number(b[1]) - Number(a[1]));
  const max = Math.max(0, ...cats.map(([, v]) => Number(v)));

  return (
    <Screen>
      {canAdd ? (
        adding ? <AddExpense onDone={() => { setAdding(false); refresh(); }} onCancel={() => setAdding(false)} />
          : <Button title={`+ ${t('exp.add')}`} onPress={() => setAdding(true)} testID="exp-add" />
      ) : null}

      <PeriodPicker value={key} onChange={setKey} keys={['today', 'yesterday', 'last_7', 'this_month', 'last_month']} />
      <Text variant="caption" muted style={{ textAlign: 'center' }}>{periodLabel(p, lang, t)}</Text>
      {!canReadAll ? <Text variant="caption" muted>{t('exp.ownOnly')}</Text> : null}

      {q.isLoading ? <Loading /> : q.error || !q.data ? <ErrorView error={q.error} onRetry={q.refetch} /> : (
        <>
          <Card>
            <Text variant="caption" muted>{t('exp.total')}</Text>
            <Figure testID="exp-total" size={32} value={formatMoney(summary?.total_amount ?? '0', lang)} />
            {cats.length ? cats.map(([c, v]) => (
              <View key={c} style={{ gap: 4 }}>
                <Row style={{ justifyContent: 'space-between' }}>
                  <Text>{t(`exp.cat.${c}`)}</Text>
                  <Text bold>{formatMoney(v, lang)}</Text>
                </Row>
                <Bar value={Number(v)} max={max} />
              </View>
            )) : null}
          </Card>

          <Section title={t('exp.list')}>
            {canReadAll ? <SwitchRow label={t('exp.showVoided')} value={withVoided} onValueChange={setWithVoided} testID="exp-show-voided" /> : null}
            {q.data.items.length ? q.data.items.map((e) => <ExpenseRow key={e.id} e={e} onChanged={refresh} />)
              : <Text muted style={{ textAlign: 'center', paddingVertical: 16 }}>{t('exp.empty')}</Text>}
          </Section>
        </>
      )}
    </Screen>
  );
}

function Bar({ value, max }: { value: number; max: number }) {
  const theme = useTheme();
  const pct = max > 0 ? Math.max(2, Math.round((value / max) * 100)) : 0;
  return (
    <View style={{ height: 6, borderRadius: 3, backgroundColor: theme.colors.surfaceAlt, overflow: 'hidden' }}>
      <View style={{ width: `${pct}%`, height: 6, borderRadius: 3, backgroundColor: theme.colors.primary }} />
    </View>
  );
}

function AddExpense({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const { t, lang } = useI18n();
  const theme = useTheme();
  const s = useSession();
  const branches = useBranches();
  const active = (branches.data ?? []).filter((b) => b.is_active);
  const [category, setCategory] = useState<ExpenseCategory>('supplies');
  const [amount, setAmount] = useState('');
  const [day, setDay] = useState<'today' | 'yesterday'>('today');
  const [method, setMethod] = useState<Method>('cash');
  const [note, setNote] = useState('');
  const [branch, setBranch] = useState<string>(s.branchId ?? '');
  const [error, setError] = useState<string | null>(null);
  const [key, setKey] = useState(() => newKey('expense'));
  // Owners with one branch book against it, so cash expenses reach that branch's drawer.
  useEffect(() => { if (!s.branchId && !branch && active.length) setBranch(active[0].id); }, [active.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const date = cairoDate(day === 'today' ? 0 : -1);
  const canSeeDay = s.can(PERMISSIONS.CASH_CLOSE) || s.can(PERMISSIONS.REPORTS_READ);
  const dayQ = useQuery({
    queryKey: ['cash', 'day', branch, date],
    queryFn: () => api.cash.day({ branch_id: branch, date }),
    enabled: canSeeDay && method === 'cash' && !!branch,
  });
  const clean = asciiDigits(amount.trim());

  const m = useMutation({
    mutationFn: () => api.expenses.create({
      category, amount: clean, expense_date: date, payment_method: method, branch_id: branch || undefined,
      description: note.trim() || undefined, idempotency_key: key,
    }),
    onSuccess: () => { haptic.success(); setKey(newKey('expense')); notify(t('exp.saved')); onDone(); },
    onError: (e) => setError(errorMessage(e, t)),
  });
  const submit = async () => {
    setError(null);
    if (!amountOk(clean)) return setError(t('exp.invalid'));
    const money = formatMoney(clean, lang);
    const ok = await confirmAction(t('exp.add'), `${t(`exp.cat.${category}`)} · ${money} · ${t(`pay.${method}`)}`, { ok: t('common.confirm'), cancel: t('common.cancel') });
    if (ok) m.mutate();
  };

  return (
    <Card>
      <Text variant="title">{t('exp.add')}</Text>
      <Text variant="caption" muted>{t('exp.category')}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {CATEGORIES.map((c) => (
          <Card key={c.value} selected={category === c.value} onPress={() => setCategory(c.value)} style={{ width: '31%', alignItems: 'center', padding: 10 }}>
            <IconTile name={c.icon} size={36} />
            <Text variant="caption" bold style={{ textAlign: 'center' }} testID={`exp-cat-${c.value}`}>{t(`exp.cat.${c.value}`)}</Text>
          </Card>
        ))}
      </View>
      <Input label={t('exp.amount')} value={amount} onChangeText={setAmount} keyboardType="decimal-pad" testID="exp-amount" />
      <Text variant="caption" muted>{t('exp.date')}</Text>
      <Choice options={[{ value: 'today', label: t('rep.today') }, { value: 'yesterday', label: t('rep.yesterday') }]} value={day} onChange={setDay} />
      <Text variant="caption" muted>{t('exp.method')}</Text>
      <Choice<Method> options={METHODS.map((x) => ({ value: x, label: t(`pay.${x}`) }))} value={method} onChange={setMethod} />
      {!s.branchId && active.length > 1 ? (
        <>
          <Text variant="caption" muted>{t('exp.branch')}</Text>
          <Choice<string> options={[...active.map((b) => ({ value: b.id, label: b.name })), { value: '', label: t('exp.salonWide') }]} value={branch} onChange={setBranch} />
        </>
      ) : null}
      <Input label={t('exp.note')} value={note} onChangeText={setNote} testID="exp-note" />
      {method === 'cash' ? <Text variant="caption" muted>{t('exp.cashHint')}</Text> : null}
      {method === 'cash' && dayQ.data?.closing ? <Text color={theme.colors.warning} testID="exp-closed">⚠ {t('exp.closedHint')}</Text> : null}
      {error ? <Text color={theme.colors.danger} testID="exp-error">{error}</Text> : null}
      <Button title={amountOk(clean) ? t('exp.save', { amount: formatMoney(clean, lang) }) : t('exp.add')} onPress={() => void submit()} loading={m.isPending} disabled={!amount} testID="exp-save" />
      <Button variant="ghost" title={t('common.cancel')} onPress={onCancel} />
    </Card>
  );
}

function ExpenseRow({ e, onChanged }: { e: Expense; onChanged: () => void }) {
  const { t, lang } = useI18n();
  const theme = useTheme();
  const s = useSession();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const v = useMutation({
    mutationFn: () => api.expenses.void(e.id, reason.trim()),
    onSuccess: () => { setOpen(false); setReason(''); onChanged(); },
    onError: (err) => notify(errorMessage(err, t)),
  });
  const voided = !!e.voided_at;
  return (
    <Card style={voided ? { opacity: 0.6 } : undefined}>
      <Row style={{ gap: 12 }}>
        <IconTile name={iconOf(e.category)} size={40} tone={voided ? 'ink' : 'brass'} />
        <View style={{ flex: 1 }}>
          <Text bold>{e.description || t(`exp.cat.${e.category}`)}</Text>
          <Text variant="caption" muted>
            {[t(`exp.cat.${e.category}`), formatDate(`${e.expense_date}T12:00:00Z`, lang, { day: 'numeric', month: 'short' }), t(`pay.${e.payment_method}`)].join(' · ')}
          </Text>
          {e.recorded_by_name ? <Text variant="caption" muted>{t('exp.by', { name: e.recorded_by_name })}</Text> : null}
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <Text bold style={voided ? { textDecorationLine: 'line-through' } : undefined}>{formatMoney(e.amount, lang)}</Text>
          {voided ? <Text variant="caption" color={theme.colors.danger}>{t('exp.voided')}</Text> : null}
        </View>
      </Row>
      {voided && e.void_reason ? <Text variant="caption" muted>{e.void_reason}</Text> : null}
      {!voided && s.can(PERMISSIONS.EXPENSES_VOID) ? (
        !open ? <Button variant="ghost" title={t('exp.void')} onPress={() => setOpen(true)} testID={`exp-void-${e.id}`} /> : (
          <>
            <Input label={t('exp.voidReason')} value={reason} onChangeText={setReason} testID="exp-void-reason" />
            <Button variant="danger" title={t('exp.void')} disabled={reason.trim().length < 3} loading={v.isPending} onPress={() => v.mutate()} testID="exp-void-confirm" />
          </>
        )
      ) : null}
    </Card>
  );
}
