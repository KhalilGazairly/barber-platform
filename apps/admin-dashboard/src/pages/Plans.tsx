import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import type { SubscriptionPlan } from '@barber/api-client';
import { api } from '../lib/api';
import { fmt, useI18n } from '../lib/i18n';
import { Dialog, ErrorBox, Field, Loading, Table, errorText } from '../ui';

const planForm = z.object({
  code: z.string().regex(/^[a-z0-9_]{2,50}$/),
  name_ar: z.string().trim().min(1).max(100),
  name_en: z.string().trim().min(1).max(100),
  price_monthly: z.string().regex(/^\d+(\.\d{1,2})?$/),
  max_branches: z.coerce.number().int().min(1),
  max_staff: z.coerce.number().int().min(1),
  trial_days: z.coerce.number().int().min(0).max(90),
  is_active: z.boolean(),
});
type PlanIn = z.input<typeof planForm>;
type PlanOut = z.output<typeof planForm>;

export function PlansPage() {
  const { t, lang } = useI18n();
  const [editing, setEditing] = useState<SubscriptionPlan | 'new' | null>(null);
  const q = useQuery({ queryKey: ['platform', 'plans'], queryFn: api.platform.plans });
  return (
    <>
      <h1>{t('nav.plans')}</h1>
      <div className="toolbar"><button className="btn" onClick={() => setEditing('new')}>{t('act.newPlan')}</button></div>
      {q.isLoading ? <Loading /> : q.error ? <ErrorBox error={q.error} onRetry={() => void q.refetch()} /> : (
        <Table empty={!q.data?.length} head={[t('plan.code'), t('col.name'), t('col.price'), t('col.limits'), t('col.trial'), t('col.active'), '']}>
          {q.data?.map((p) => (
            <tr key={p.id}>
              <td dir="ltr">{p.code}</td>
              <td>{lang === 'ar' ? p.name_ar : p.name_en}</td>
              <td>{fmt.money(p.price_monthly, lang)}</td>
              <td>{t('plan.limits', { b: p.max_branches, s: p.max_staff })}</td>
              <td>{t('common.days', { n: p.trial_days })}</td>
              <td>{p.is_active ? '✓' : '—'}</td>
              <td><button className="btn ghost" onClick={() => setEditing(p)}>{t('act.edit')}</button></td>
            </tr>
          ))}
        </Table>
      )}
      {editing ? <PlanDialog plan={editing === 'new' ? null : editing} onClose={() => setEditing(null)} /> : null}
    </>
  );
}

function PlanDialog({ plan, onClose }: { plan: SubscriptionPlan | null; onClose: () => void }) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const { register, handleSubmit, formState } = useForm<PlanIn, unknown, PlanOut>({
    resolver: zodResolver(planForm),
    defaultValues: plan
      ? { code: plan.code, name_ar: plan.name_ar, name_en: plan.name_en, price_monthly: plan.price_monthly, max_branches: plan.max_branches, max_staff: plan.max_staff, trial_days: plan.trial_days, is_active: plan.is_active }
      : { code: '', name_ar: '', name_en: '', price_monthly: '', max_branches: 1, max_staff: 5, trial_days: 14, is_active: true },
  });
  const m = useMutation({
    // features are kept as they are; the code is the plan's identity (upsert key)
    mutationFn: (v: PlanOut) => api.platform.upsertPlan({ ...v, features: plan?.features ?? {} }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['platform', 'plans'] }); onClose(); },
  });
  const err = (k: keyof PlanIn) => (formState.errors[k] ? '✕' : undefined);
  return (
    <Dialog title={plan ? `${t('act.edit')} · ${plan.code}` : t('act.newPlan')} onClose={onClose}>
      <form onSubmit={handleSubmit((v) => m.mutate(v))} noValidate className="grid2">
        <Field label={t('plan.code')} error={err('code')}><input {...register('code')} dir="ltr" readOnly={!!plan} /></Field>
        <Field label={t('plan.price')} error={err('price_monthly')}><input {...register('price_monthly')} inputMode="decimal" dir="ltr" /></Field>
        <Field label={t('plan.nameAr')} error={err('name_ar')}><input {...register('name_ar')} dir="rtl" /></Field>
        <Field label={t('plan.nameEn')} error={err('name_en')}><input {...register('name_en')} dir="ltr" /></Field>
        <Field label={t('plan.maxBranches')} error={err('max_branches')}><input {...register('max_branches')} type="number" min={1} /></Field>
        <Field label={t('plan.maxStaff')} error={err('max_staff')}><input {...register('max_staff')} type="number" min={1} /></Field>
        <Field label={t('plan.trialDays')} error={err('trial_days')}><input {...register('trial_days')} type="number" min={0} max={90} /></Field>
        <label className="check"><input type="checkbox" {...register('is_active')} /> {t('plan.active')}</label>
        {m.error ? <div className="error span2" role="alert">{errorText(m.error, t('common.error'))}</div> : null}
        <div className="dialog-actions span2">
          <button type="button" className="btn ghost" onClick={onClose}>{t('act.cancel')}</button>
          <button type="submit" className="btn" disabled={m.isPending}>{t('act.save')}</button>
        </div>
      </form>
    </Dialog>
  );
}
