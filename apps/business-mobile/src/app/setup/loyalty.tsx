import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  Button, Card, Choice, EmptyState, ErrorView, Input, Loading, Row, Screen, Section, SwitchRow, Text,
  errorMessage, formatMoney, haptic, useI18n, useTheme,
} from '@barber/mobile-core';
import type { RewardDetail } from '@barber/api-client';
import { api } from '../../lib/api';
import { useSession } from '../../lib/session';
import { svcName } from '../../lib/use-catalog';
import { Field, SavedNote, StatusBadgeText, asciiDigits, useSavedFlash, v } from '../../components/setup-ui';

const bad = 'bk.invalidNumber';
const schema = z.object({
  is_active: z.boolean(),
  earn_type: z.enum(['per_visit', 'per_amount', 'stamps']),
  points_per_visit: v.int(bad, 0, 10_000),
  points_per_amount_unit: v.int(bad, 0, 10_000),
  amount_unit: v.money(bad),
  stamps_required: v.optInt(bad, 1, 100),
  min_invoice_amount: v.money(bad),
  points_expiry_days: v.optInt(bad, 1, 3650),
}).refine((f) => f.earn_type !== 'stamps' || f.stamps_required !== undefined, { message: bad, path: ['stamps_required'] });
type FormIn = z.input<typeof schema>;
type FormOut = z.output<typeof schema>;

/** Loyalty program settings and the rewards customers can redeem points for. */
export default function Loyalty() {
  const { t } = useI18n();
  const theme = useTheme();
  const s = useSession();
  const qc = useQueryClient();
  const salonId = s.membership?.salon_id;
  const program = useQuery({ queryKey: ['loyalty-program', salonId], queryFn: api.loyalty.program });
  const [error, setError] = useState<string | null>(null);
  const [saved, flash] = useSavedFlash();
  const { control, handleSubmit, reset, watch, formState } = useForm<FormIn, unknown, FormOut>({
    resolver: zodResolver(schema),
    defaultValues: { is_active: false, earn_type: 'per_visit', points_per_visit: '10', points_per_amount_unit: '1', amount_unit: '10', stamps_required: '', min_invoice_amount: '0', points_expiry_days: '' },
  });
  useEffect(() => {
    const p = program.data;
    if (p) reset({
      is_active: p.is_active, earn_type: p.earn_type, points_per_visit: String(p.points_per_visit), points_per_amount_unit: String(p.points_per_amount_unit),
      amount_unit: String(Number(p.amount_unit)), stamps_required: p.stamps_required ? String(p.stamps_required) : '',
      min_invoice_amount: String(Number(p.min_invoice_amount)), points_expiry_days: p.points_expiry_days ? String(p.points_expiry_days) : '',
    });
  }, [program.data, reset]);

  const save = handleSubmit(async (f) => {
    setError(null);
    try {
      await api.loyalty.setProgram(f);
      flash();
      await qc.invalidateQueries({ queryKey: ['loyalty-program'] });
    } catch (e) {
      haptic.warning();
      setError(errorMessage(e, t));
    }
  });

  if (program.isLoading) return <Loading />;
  if (program.error) return <ErrorView error={program.error} onRetry={program.refetch} />;
  const earn = watch('earn_type');
  return (
    <Screen>
      <Section title={t('loy.program')}>
        <Controller control={control} name="is_active" render={({ field }) => <SwitchRow label={t('loy.active')} value={field.value} onValueChange={field.onChange} testID="loyalty-active" />} />
        <Text variant="caption" muted>{t('loy.earn')}</Text>
        <Controller control={control} name="earn_type" render={({ field }) => (
          <Choice options={(['per_visit', 'per_amount', 'stamps'] as const).map((x) => ({ value: x, label: t(`loy.earn.${x}`) }))} value={field.value} onChange={field.onChange} />
        )} />
        {earn === 'per_visit' ? <Field control={control} name="points_per_visit" label={t('loy.pointsPerVisit')} numeric="int" /> : null}
        {earn === 'per_amount' ? (
          <Row style={{ alignItems: 'flex-start' }}>
            <View style={{ flex: 1 }}><Field control={control} name="points_per_amount_unit" label={t('loy.pointsPerUnit')} numeric="int" /></View>
            <View style={{ flex: 1 }}><Field control={control} name="amount_unit" label={t('loy.amountUnit')} numeric="decimal" /></View>
          </Row>
        ) : null}
        {earn === 'stamps' ? <Field control={control} name="stamps_required" label={t('loy.stamps')} numeric="int" /> : null}
        <Field control={control} name="min_invoice_amount" label={t('loy.minInvoice')} numeric="decimal" />
        <Field control={control} name="points_expiry_days" label={t('loy.expiry')} numeric="int" />
        {error ? <Text color={theme.colors.danger} testID="error">{error}</Text> : null}
        <Button title={t('common.save')} onPress={save} loading={formState.isSubmitting} testID="save" />
        <SavedNote show={saved} />
      </Section>
      <Rewards />
    </Screen>
  );
}

function Rewards() {
  const { t, lang } = useI18n();
  const theme = useTheme();
  const s = useSession();
  const qc = useQueryClient();
  const salonId = s.membership?.salon_id;
  const rewards = useQuery({ queryKey: ['rewards', salonId, 'all'], queryFn: api.loyalty.rewards });
  const services = useQuery({ queryKey: ['services', salonId, 'all'], queryFn: api.services.all });
  const toggle = useMutation({
    mutationFn: (r: RewardDetail) => api.loyalty.setRewardActive(r.id, !r.is_active),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['rewards'] }),
  });
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [type, setType] = useState<'free_service' | 'discount_amount' | 'discount_percent'>('free_service');
  const [serviceId, setServiceId] = useState<string>();
  const [cost, setCost] = useState('');
  const [discount, setDiscount] = useState('');
  const [days, setDays] = useState('30');
  const [error, setError] = useState<string | null>(null);
  const create = useMutation({
    mutationFn: () => api.loyalty.createReward({
      name_ar: name.trim(), reward_type: type, points_cost: Number(asciiDigits(cost)), valid_days: Number(asciiDigits(days)),
      service_id: type === 'free_service' ? serviceId : undefined, discount_value: type === 'free_service' ? undefined : asciiDigits(discount),
    }),
    onSuccess: () => { haptic.success(); setOpen(false); setName(''); setCost(''); setDiscount(''); void qc.invalidateQueries({ queryKey: ['rewards'] }); },
    onError: (e) => setError(errorMessage(e, t)),
  });
  const submit = () => {
    setError(null);
    const c = asciiDigits(cost), d = asciiDigits(discount), vd = asciiDigits(days);
    const ok = name.trim() && /^\d+$/.test(c) && +c >= 1 && /^\d+$/.test(vd) && +vd >= 1 && +vd <= 365
      && (type === 'free_service' ? !!serviceId : /^\d{1,10}(\.\d{1,2})?$/.test(d) && +d > 0 && (type !== 'discount_percent' || +d <= 100));
    if (!ok) return setError(t('loy.invalid'));
    create.mutate();
  };
  const serviceName = (id: string | null) => { const x = services.data?.find((v) => v.id === id); return x ? svcName(x, lang) : ''; };

  return (
    <Section title={t('loy.rewards')}>
      {!open ? <Button title={t('loy.newReward')} variant="secondary" onPress={() => setOpen(true)} testID="reward-new" /> : (
        <Card>
          <Input label={t('loy.rewardName')} value={name} onChangeText={setName} testID="reward-name" />
          <Choice options={(['free_service', 'discount_amount', 'discount_percent'] as const).map((x) => ({ value: x, label: t(`loy.type.${x}`) }))} value={type} onChange={setType} />
          {type === 'free_service' ? (
            <Choice options={(services.data ?? []).filter((x) => x.is_active).map((x) => ({ value: x.id, label: svcName(x, lang) }))} value={serviceId} onChange={setServiceId} />
          ) : (
            <Input label={`${t('loy.discount')}${type === 'discount_percent' ? ' ٪' : ''}`} value={discount} onChangeText={setDiscount} keyboardType="decimal-pad" />
          )}
          <Row style={{ alignItems: 'flex-start' }}>
            <View style={{ flex: 1 }}><Input label={t('loy.cost')} value={cost} onChangeText={setCost} keyboardType="number-pad" testID="reward-cost" /></View>
            <View style={{ flex: 1 }}><Input label={t('loy.validDays')} value={days} onChangeText={setDays} keyboardType="number-pad" /></View>
          </Row>
          {error ? <Text color={theme.colors.danger}>{error}</Text> : null}
          <Row>
            <View style={{ flex: 1 }}><Button title={t('common.cancel')} variant="ghost" onPress={() => setOpen(false)} /></View>
            <View style={{ flex: 2 }}><Button title={t('common.save')} onPress={submit} loading={create.isPending} testID="reward-save" /></View>
          </Row>
        </Card>
      )}
      {rewards.data && !rewards.data.length ? <EmptyState icon="gift-outline" title={t('loy.emptyRewards')} body={t('loy.emptyRewardsBody')} /> : null}
      {(rewards.data ?? []).map((r) => (
        <Card key={r.id}>
          <Row style={{ justifyContent: 'space-between' }}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text bold muted={!r.is_active}>{lang === 'en' && r.name_en ? r.name_en : r.name_ar}</Text>
              <Text variant="caption" muted>
                {r.reward_type === 'free_service' ? serviceName(r.service_id)
                  : r.reward_type === 'discount_percent' ? `${Number(r.discount_value)}%` : formatMoney(r.discount_value ?? 0, lang)}
              </Text>
              {!r.is_active ? <StatusBadgeText label={t('setup.inactive')} /> : null}
            </View>
            <Text bold color={theme.colors.primary}>{t('loy.points', { n: r.points_cost })}</Text>
          </Row>
          <SwitchRow label={r.is_active ? t('setup.active') : t('setup.inactive')} value={r.is_active} onValueChange={() => toggle.mutate(r)} />
        </Card>
      ))}
    </Section>
  );
}
