import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Button, Choice, ErrorView, Loading, Screen, Section, SwitchRow, Text, errorMessage, haptic, useI18n, useTheme } from '@barber/mobile-core';
import { api } from '../../lib/api';
import { useSession } from '../../lib/session';
import { Field, SavedNote, asciiDigits, useSavedFlash, v } from '../../components/setup-ui';

const bad = 'bk.invalidNumber';
const schema = z.object({
  allow_online_booking: z.boolean(),
  auto_confirm_bookings: z.boolean(),
  booking_slot_interval_minutes: z.union([z.literal(5), z.literal(10), z.literal(15), z.literal(20), z.literal(30), z.literal(60)]),
  min_booking_notice_minutes: v.int(bad, 0, 10080),
  max_booking_advance_days: v.int(bad, 1, 365),
  default_buffer_minutes: v.int(bad, 0, 120),
  cancellation_notice_minutes: v.int(bad, 0, 10080),
  queue_assignment_mode: z.enum(['customer_choice', 'automatic', 'both']),
  queue_turn_approaching_threshold: v.int(bad, 1, 20),
  tax_enabled: z.boolean(),
  tax_rate: z.string().transform(asciiDigits).refine((x) => /^\d{1,3}(\.\d{1,2})?$/.test(x) && +x <= 100, bad).transform(Number),
  prices_include_tax: z.boolean(),
  receipt_footer: v.optText(500),
});
type FormIn = z.input<typeof schema>;
type FormOut = z.output<typeof schema>;

/** Salon-wide booking, queue and VAT settings. */
export default function BookingSettings() {
  const { t } = useI18n();
  const theme = useTheme();
  const s = useSession();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['settings', s.membership?.salon_id], queryFn: api.salon.settings });
  const [error, setError] = useState<string | null>(null);
  const [saved, flash] = useSavedFlash();
  const { control, handleSubmit, reset, watch, formState } = useForm<FormIn, unknown, FormOut>({ resolver: zodResolver(schema) });
  useEffect(() => {
    const d = q.data;
    if (d) reset({
      allow_online_booking: d.allow_online_booking, auto_confirm_bookings: d.auto_confirm_bookings,
      booking_slot_interval_minutes: d.booking_slot_interval_minutes as FormIn['booking_slot_interval_minutes'],
      min_booking_notice_minutes: String(d.min_booking_notice_minutes), max_booking_advance_days: String(d.max_booking_advance_days),
      default_buffer_minutes: String(d.default_buffer_minutes), cancellation_notice_minutes: String(d.cancellation_notice_minutes),
      queue_assignment_mode: d.queue_assignment_mode, queue_turn_approaching_threshold: String(d.queue_turn_approaching_threshold),
      tax_enabled: d.tax_enabled, tax_rate: String(Number(d.tax_rate)), prices_include_tax: d.prices_include_tax, receipt_footer: d.receipt_footer ?? '',
    });
  }, [q.data, reset]);

  const save = handleSubmit(async (f) => {
    setError(null);
    try {
      await api.salon.updateSettings({ ...f, receipt_footer: f.receipt_footer || null });
      flash();
      await qc.invalidateQueries({ queryKey: ['settings'] });
    } catch (e) {
      haptic.warning();
      setError(errorMessage(e, t));
    }
  });

  if (q.isLoading || !q.data) return q.error ? <ErrorView error={q.error} onRetry={q.refetch} /> : <Loading />;
  const sw = (name: 'allow_online_booking' | 'auto_confirm_bookings' | 'tax_enabled' | 'prices_include_tax', label: string, hint?: string) => (
    <Controller control={control} name={name} render={({ field }) => <SwitchRow label={label} hint={hint} value={!!field.value} onValueChange={field.onChange} testID={name} />} />
  );
  return (
    <Screen>
      <Section title={t('bk.online')}>
        {sw('allow_online_booking', t('bk.allowOnline'))}
        {sw('auto_confirm_bookings', t('bk.autoConfirm'), t('bk.autoConfirmHint'))}
        <Text variant="caption" muted>{t('bk.interval')}</Text>
        <Controller control={control} name="booking_slot_interval_minutes" render={({ field }) => (
          <Choice options={([5, 10, 15, 20, 30, 60] as const).map((n) => ({ value: n, label: t('setup.minutesShort', { n }) }))} value={field.value} onChange={field.onChange} />
        )} />
        <Field control={control} name="min_booking_notice_minutes" label={t('bk.notice')} numeric="int" />
        <Field control={control} name="max_booking_advance_days" label={t('bk.advance')} numeric="int" />
        <Field control={control} name="default_buffer_minutes" label={t('bk.buffer')} numeric="int" />
        <Field control={control} name="cancellation_notice_minutes" label={t('bk.cancelNotice')} numeric="int" />
      </Section>
      <Section title={t('bk.queue')}>
        <Text variant="caption" muted>{t('bk.queueMode')}</Text>
        <Controller control={control} name="queue_assignment_mode" render={({ field }) => (
          <Choice options={(['both', 'customer_choice', 'automatic'] as const).map((m) => ({ value: m, label: t(`bk.mode.${m}`) }))} value={field.value} onChange={field.onChange} />
        )} />
        <Field control={control} name="queue_turn_approaching_threshold" label={t('bk.approaching')} numeric="int" />
      </Section>
      <Section title={t('bk.tax')}>
        {sw('tax_enabled', t('bk.taxEnabled'))}
        {watch('tax_enabled') ? (
          <>
            <Field control={control} name="tax_rate" label={t('bk.taxRate')} numeric="decimal" />
            {sw('prices_include_tax', t('bk.pricesIncludeTax'))}
          </>
        ) : null}
        <Field control={control} name="receipt_footer" label={t('bk.footer')} multiline />
      </Section>
      {error ? <Text color={theme.colors.danger} testID="error">{error}</Text> : null}
      <Button title={t('common.save')} onPress={save} loading={formState.isSubmitting} testID="save" />
      <SavedNote show={saved} />
    </Screen>
  );
}
