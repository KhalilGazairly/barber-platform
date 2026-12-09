import { View } from 'react-native';
import { useEffect, useMemo, useState } from 'react';
import { router, useLocalSearchParams, useNavigation } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { PERMISSIONS } from '@barber/shared-types';
import {
  Avatar, Button, Card, Chip, Choice, ErrorView, Input, Loading, Row, Screen, Section, SwitchRow, Text,
  cairoDate, cairoDayRange, errorMessage, formatDate, haptic, toE164, useI18n, useTheme,
} from '@barber/mobile-core';
import type { WorkingPeriod } from '@barber/api-client';
import { api } from '../../../lib/api';
import { useSession } from '../../../lib/session';
import { svcName, useBranches } from '../../../lib/use-catalog';
import { DayPeriods, HoursEditor, daysValid, fromDays, toDays } from '../../../components/hours-editor';
import { Field, SavedNote, asciiDigits, useSavedFlash, v } from '../../../components/setup-ui';
import { StaffAccount } from '../../../components/staff-account';

const schema = z.object({
  display_name: v.text('barber.invalidName'),
  phone: z.string().transform(asciiDigits).refine((p) => p === '' || !!toE164(p), 'barber.invalidPhone'),
  title: v.optText(80),
  is_bookable: z.boolean(),
  status: z.enum(['active', 'inactive', 'terminated']),
});
type FormIn = z.input<typeof schema>;
type FormOut = z.output<typeof schema>;

const sameHours = (a: WorkingPeriod[], b: WorkingPeriod[]) => JSON.stringify(a) === JSON.stringify(b);

/** Create (id = "new") or edit a barber: profile, services, working hours, branch transfer and time off. */
export default function BarberForm() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const isNew = id === 'new';
  const { t, lang } = useI18n();
  const theme = useTheme();
  const nav = useNavigation();
  const s = useSession();
  const qc = useQueryClient();
  const salonId = s.membership?.salon_id;
  const canHours = s.can(PERMISSIONS.STAFF_SCHEDULE_MANAGE);
  const branches = useBranches();
  const services = useQuery({ queryKey: ['services', salonId, 'all'], queryFn: api.services.all });
  const staff = useQuery({ queryKey: ['staff', salonId, 'detail', id], queryFn: () => api.staff.get(id), enabled: !isNew });

  const [branchId, setBranchId] = useState<string | null>(s.branchId);
  const branchHours = useQuery({ queryKey: ['branch', branchId], queryFn: () => api.branches.get(branchId!), enabled: !!branchId });
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [days, setDays] = useState<DayPeriods>({});
  const [error, setError] = useState<string | null>(null);
  const [saved, flash] = useSavedFlash();

  const { control, handleSubmit, reset, formState } = useForm<FormIn, unknown, FormOut>({
    resolver: zodResolver(schema),
    defaultValues: { display_name: '', phone: '', title: '', is_bookable: true, status: 'active' },
  });
  useEffect(() => { nav.setOptions({ title: isNew ? t('barber.new') : staff.data?.display_name ?? '' }); }, [nav, isNew, t, staff.data]);
  // new barber: start from the branch hours (the API requires a barber's hours to sit inside them)
  useEffect(() => { if (isNew && branchHours.data) setDays(toDays(branchHours.data.working_hours)); }, [isNew, branchHours.data]);
  useEffect(() => {
    const d = staff.data;
    if (!d) return;
    reset({ display_name: d.display_name, phone: d.phone_normalized ?? '', title: d.title ?? '', is_bookable: d.is_bookable, status: d.status as FormIn['status'] });
    setPicked(new Set(d.services.map((x) => x.service_id)));
    setDays(toDays(d.working_hours));
    setBranchId(d.branch_id);
  }, [staff.data, reset]);

  const activeServices = useMemo(() => (services.data ?? []).filter((x) => x.is_active), [services.data]);
  const refresh = () => qc.invalidateQueries({ queryKey: ['staff'] });

  const save = handleSubmit(async (f) => {
    setError(null);
    if (!daysValid(days)) return setError(t('hours.invalid'));
    const hours = fromDays(days);
    const phone = f.phone ? toE164(f.phone)! : null;
    try {
      if (isNew) {
        if (!branchId) return setError(t('branch.pick'));
        const created = await api.staff.create({
          display_name: f.display_name, branch_id: branchId, phone: phone ?? undefined, title: f.title || undefined, is_bookable: f.is_bookable,
          service_ids: [...picked], working_hours: canHours ? hours : undefined,
        });
        haptic.success();
        await refresh();
        router.replace(`/setup/barber/${created.id}`);
        return;
      }
      const d = staff.data!;
      await api.staff.update(id, { display_name: f.display_name, phone, title: f.title || null, is_bookable: f.is_bookable, status: f.status });
      const before = new Set(d.services.map((x) => x.service_id));
      if (before.size !== picked.size || [...picked].some((x) => !before.has(x))) {
        await api.staff.setServices(id, { services: [...picked].map((service_id) => ({ service_id })) });
      }
      if (canHours && !sameHours(fromDays(toDays(d.working_hours)), hours)) await api.staff.setHours(id, hours);
      flash();
      await refresh();
    } catch (e) {
      haptic.warning();
      setError(errorMessage(e, t));
    }
  });

  if (!isNew && staff.isLoading) return <Loading />;
  if (!isNew && staff.error) return <ErrorView error={staff.error} onRetry={staff.refetch} />;
  const multiBranch = (branches.data?.filter((b) => b.is_active).length ?? 0) > 1 && !s.membership?.branch_id;

  return (
    <Screen>
      {!isNew && staff.data ? (
        <Row style={{ gap: 12 }}>
          <Avatar name={staff.data.display_name} uri={staff.data.photo_url} size={64} ring />
          <Text muted>{branches.data?.find((b) => b.id === staff.data.branch_id)?.name}</Text>
        </Row>
      ) : null}
      <Field control={control} name="display_name" label={t('barber.name')} testID="barber-name" />
      <Field control={control} name="phone" label={t('barber.phone')} testID="barber-phone" />
      <Field control={control} name="title" label={t('barber.titleLabel')} />
      {isNew && multiBranch ? (
        <Section title={t('barber.branch')}>
          <Choice options={branches.data!.filter((b) => b.is_active).map((b) => ({ value: b.id, label: b.name }))} value={branchId ?? undefined} onChange={setBranchId} />
        </Section>
      ) : null}
      <Controller control={control} name="is_bookable" render={({ field }) => (
        <SwitchRow label={t('barber.bookable')} value={field.value} onValueChange={field.onChange} />
      )} />
      {!isNew ? (
        <Section title={t('barber.status')}>
          <Controller control={control} name="status" render={({ field }) => (
            <Choice options={(['active', 'inactive', 'terminated'] as const).map((x) => ({ value: x, label: t(`barber.status.${x}`) }))} value={field.value} onChange={field.onChange} />
          )} />
        </Section>
      ) : null}
      <Section title={t('barber.services')}>
        <Row wrap>
          {activeServices.map((x) => (
            <Chip key={x.id} label={svcName(x, lang)} selected={picked.has(x.id)} onPress={() => setPicked((p) => {
              const n = new Set(p);
              if (n.has(x.id)) n.delete(x.id); else n.add(x.id);
              return n;
            })} />
          ))}
        </Row>
      </Section>
      {canHours ? (
        <Section title={t('barber.hours')}>
          <Text variant="caption" muted>{t('barber.hoursHint')}</Text>
          <HoursEditor value={days} onChange={setDays} testIDPrefix="bh" />
        </Section>
      ) : null}
      {error ? <Text color={theme.colors.danger} testID="error">{error}</Text> : null}
      <Button title={t('common.save')} onPress={save} loading={formState.isSubmitting} testID="save" />
      <SavedNote show={saved} />
      {!isNew && staff.data ? (
        <>
          {s.can(PERMISSIONS.MEMBERS_MANAGE) && staff.data.status !== 'terminated' ? <StaffAccount staffId={id} staffPhone={staff.data.phone_normalized} /> : null}
          {multiBranch ? <Transfer staffId={id} currentBranch={staff.data.branch_id} onDone={refresh} /> : null}
          {canHours ? <TimeOff staffId={id} /> : null}
          {staff.data.branch_history.length > 1 ? (
            <Section title={t('barber.history')}>
              {staff.data.branch_history.map((h) => (
                <Text key={h.id} variant="caption" muted>
                  {branches.data?.find((b) => b.id === h.branch_id)?.name ?? '—'} · {formatDate(h.started_at, lang, { day: 'numeric', month: 'short', year: 'numeric' })}
                  {h.ended_at ? ` ← ${formatDate(h.ended_at, lang, { day: 'numeric', month: 'short', year: 'numeric' })}` : ''}
                </Text>
              ))}
            </Section>
          ) : null}
        </>
      ) : null}
    </Screen>
  );
}

/** Decision #3: one active branch per barber; a move keeps history. Hours restart from the new branch's hours. */
function Transfer({ staffId, currentBranch, onDone }: { staffId: string; currentBranch: string; onDone: () => void }) {
  const { t } = useI18n();
  const theme = useTheme();
  const branches = useBranches();
  const [to, setTo] = useState<string | undefined>();
  const [reason, setReason] = useState('');
  const m = useMutation({
    mutationFn: async () => {
      const target = await api.branches.get(to!);
      return api.staff.transfer(staffId, { branch_id: to!, reason: reason.trim() || undefined, working_hours: target.working_hours });
    },
    onSuccess: () => { haptic.success(); setTo(undefined); setReason(''); onDone(); },
  });
  return (
    <Section title={t('barber.transfer')}>
      <Card>
        <Choice options={(branches.data ?? []).filter((b) => b.is_active && b.id !== currentBranch).map((b) => ({ value: b.id, label: b.name }))} value={to} onChange={setTo} />
        <Input label={t('barber.transferReason')} value={reason} onChangeText={setReason} />
        {m.error ? <Text color={theme.colors.danger}>{errorMessage(m.error, t)}</Text> : null}
        {m.isSuccess ? <Text color={theme.colors.success}>{t('barber.transferDone')} ✓</Text> : null}
        <Button title={t('barber.transfer')} variant="secondary" disabled={!to} loading={m.isPending} onPress={() => m.mutate()} testID="transfer" />
      </Card>
    </Section>
  );
}

function TimeOff({ staffId }: { staffId: string }) {
  const { t } = useI18n();
  const theme = useTheme();
  const [from, setFrom] = useState(cairoDate(1));
  const [to, setTo] = useState(cairoDate(1));
  const [bad, setBad] = useState(false);
  const m = useMutation({
    mutationFn: () => api.staff.addTimeOff(staffId, { type: 'vacation', starts_at: cairoDayRange(asciiDigits(from)).from, ends_at: cairoDayRange(asciiDigits(to)).to }),
    onSuccess: () => haptic.success(),
  });
  const submit = () => {
    const ok = [from, to].every((d) => /^\d{4}-\d{2}-\d{2}$/.test(asciiDigits(d))) && asciiDigits(to) >= asciiDigits(from);
    setBad(!ok);
    if (ok) m.mutate();
  };
  return (
    <Section title={t('barber.timeOff')}>
      <Card>
        <Row>
          <View style={{ flex: 1 }}><Input label={t('barber.timeOffFrom')} value={from} onChangeText={setFrom} /></View>
          <View style={{ flex: 1 }}><Input label={t('barber.timeOffTo')} value={to} onChangeText={setTo} /></View>
        </Row>
        {bad ? <Text color={theme.colors.danger}>{t('barber.invalidDate')}</Text> : null}
        {m.error ? <Text color={theme.colors.danger}>{errorMessage(m.error, t)}</Text> : null}
        {m.isSuccess ? <Text color={theme.colors.success}>{t('barber.timeOffDone')} ✓</Text> : null}
        <Button title={t('barber.timeOffAdd')} variant="secondary" loading={m.isPending} onPress={submit} />
      </Card>
    </Section>
  );
}
