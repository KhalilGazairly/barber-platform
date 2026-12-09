import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import type { SalonAdminRow } from '@barber/api-client';
import { api } from '../lib/api';
import { fmt, useI18n } from '../lib/i18n';
import { Badge, Dialog, ErrorBox, Field, Loading, Pager, Table, errorText } from '../ui';

const PAGE_SIZE = 20;
type StatusAction = { salon: SalonAdminRow; status: 'active' | 'suspended' | 'closed' };

export function SalonsPage() {
  const { t, lang } = useI18n();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [action, setAction] = useState<StatusAction | null>(null);
  const [paying, setPaying] = useState<SalonAdminRow | null>(null);
  const q = useQuery({
    queryKey: ['platform', 'salons', search, status, page],
    queryFn: () => api.platform.salons({ search: search || undefined, status: status || undefined, page, page_size: PAGE_SIZE }),
  });

  return (
    <>
      <h1>{t('nav.salons')}</h1>
      <div className="toolbar">
        <input placeholder={t('salons.search')} value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} aria-label={t('salons.search')} />
        <select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} aria-label={t('col.status')}>
          <option value="">{t('salons.all')}</option>
          {['active', 'suspended', 'closed'].map((s) => <option key={s} value={s}>{t(`status.${s}`)}</option>)}
        </select>
      </div>
      {q.isLoading ? <Loading /> : q.error ? <ErrorBox error={q.error} onRetry={() => void q.refetch()} /> : (
        <>
          <Table empty={!q.data?.items.length} head={[t('col.name'), t('col.owner'), t('col.status'), t('col.plan'), t('col.periodEnd'), t('col.branches'), t('col.staff'), t('col.created'), t('col.actions')]}>
            {q.data?.items.map((s) => (
              <tr key={s.id}>
                <td><strong>{s.name}</strong><div className="muted small">{s.slug}</div></td>
                <td>{s.owner?.full_name}<div className="muted small" dir="ltr">{s.owner?.phone_normalized}</div></td>
                <td><Badge status={s.status} />{s.suspension_reason ? <div className="muted small">{s.suspension_reason}</div> : null}</td>
                <td>{s.subscription ? <>{s.subscription.plan_snapshot?.[lang === 'ar' ? 'name_ar' : 'name_en'] ?? '—'} <Badge status={s.subscription.status} /></> : '—'}</td>
                <td>{s.subscription ? fmt.date(s.subscription.status === 'trial' && s.subscription.trial_ends_at ? s.subscription.trial_ends_at : s.subscription.current_period_end, lang) : '—'}</td>
                <td>{fmt.num(s.branch_count, lang)}</td>
                <td>{fmt.num(s.staff_count, lang)}</td>
                <td>{fmt.date(s.created_at, lang)}</td>
                <td className="actions">
                  {s.status !== 'active' ? <button className="btn ghost" onClick={() => setAction({ salon: s, status: 'active' })}>{t('act.activate')}</button> : null}
                  {s.status === 'active' ? <button className="btn ghost" onClick={() => setAction({ salon: s, status: 'suspended' })}>{t('act.suspend')}</button> : null}
                  {s.status !== 'closed' ? <button className="btn ghost danger" onClick={() => setAction({ salon: s, status: 'closed' })}>{t('act.close')}</button> : null}
                  {s.status !== 'closed' ? <button className="btn ghost" onClick={() => setPaying(s)}>{t('act.recordPayment')}</button> : null}
                </td>
              </tr>
            ))}
          </Table>
          <Pager page={page} pageSize={PAGE_SIZE} total={q.data?.meta.total ?? 0} onPage={setPage} />
        </>
      )}
      {action ? <StatusDialog action={action} onClose={() => setAction(null)} /> : null}
      {paying ? <PaymentDialog salon={paying} onClose={() => setPaying(null)} /> : null}
    </>
  );
}

function StatusDialog({ action, onClose }: { action: StatusAction; onClose: () => void }) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const needsReason = action.status !== 'active';
  const m = useMutation({
    mutationFn: () => api.platform.setSalonStatus(action.salon.id, { status: action.status, reason: reason.trim() || undefined }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['platform'] }); onClose(); },
  });
  const label = { active: 'act.activate', suspended: 'act.suspend', closed: 'act.close' }[action.status];
  return (
    <Dialog title={`${t(label)} · ${action.salon.name}`} onClose={onClose}>
      {needsReason ? <Field label={t('act.reason')}><textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} rows={3} /></Field> : null}
      {m.error ? <div className="error" role="alert">{errorText(m.error, t('common.error'))}</div> : null}
      <div className="dialog-actions">
        <button className="btn ghost" onClick={onClose}>{t('act.cancel')}</button>
        <button className={`btn ${action.status === 'active' ? '' : 'danger'}`} disabled={m.isPending || (needsReason && reason.trim().length < 3)} onClick={() => m.mutate()}>{t('act.confirm')}</button>
      </div>
    </Dialog>
  );
}

const paymentForm = z.object({
  amount: z.string().regex(/^\d+(\.\d{1,2})?$/).refine((v) => Number(v) > 0),
  method: z.enum(['cash', 'card', 'mobile_wallet', 'bank_transfer']),
  months: z.coerce.number().int().min(1).max(24),
  reference: z.string().max(200).optional(),
  notes: z.string().max(500).optional(),
});
type PaymentForm = z.input<typeof paymentForm>;

function PaymentDialog({ salon, onClose }: { salon: SalonAdminRow; onClose: () => void }) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const price = salon.subscription?.plan_snapshot?.price_monthly ?? '';
  const { register, handleSubmit, formState } = useForm<PaymentForm, unknown, z.output<typeof paymentForm>>({
    resolver: zodResolver(paymentForm), defaultValues: { amount: price, method: 'bank_transfer', months: 1 },
  });
  const m = useMutation({
    mutationFn: (v: z.output<typeof paymentForm>) => api.platform.recordPayment({ salon_id: salon.id, ...v, reference: v.reference || undefined, notes: v.notes || undefined }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['platform'] }); onClose(); },
  });
  return (
    <Dialog title={`${t('act.recordPayment')} · ${salon.name}`} onClose={onClose}>
      <form onSubmit={handleSubmit((v) => m.mutate(v))} noValidate>
        <Field label={t('col.amount')} error={formState.errors.amount ? '✕' : undefined}><input {...register('amount')} inputMode="decimal" dir="ltr" /></Field>
        <Field label={t('col.method')}>
          <select {...register('method')}>{['bank_transfer', 'mobile_wallet', 'cash', 'card'].map((x) => <option key={x} value={x}>{t(`pay.${x}`)}</option>)}</select>
        </Field>
        <Field label={t('act.months')} error={formState.errors.months ? '✕' : undefined}><input {...register('months')} type="number" min={1} max={24} /></Field>
        <Field label={t('col.reference')}><input {...register('reference')} dir="ltr" /></Field>
        <Field label={t('act.notes')}><textarea {...register('notes')} rows={2} /></Field>
        {m.error ? <div className="error" role="alert">{errorText(m.error, t('common.error'))}</div> : null}
        <div className="dialog-actions">
          <button type="button" className="btn ghost" onClick={onClose}>{t('act.cancel')}</button>
          <button type="submit" className="btn" disabled={m.isPending}>{t('act.save')}</button>
        </div>
      </form>
    </Dialog>
  );
}
