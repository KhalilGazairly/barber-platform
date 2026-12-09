import { useState } from 'react';
import { View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Button, Card, Choice, EmptyState, ErrorView, Input, Loading, Row, Screen, Section, Text,
  cairoDate, confirmAction, errorMessage, formatDate, formatMoney, haptic, useI18n, useTheme,
} from '@barber/mobile-core';
import type { CommissionRule } from '@barber/api-client';
import { api } from '../../lib/api';
import { useSession } from '../../lib/session';
import { svcName } from '../../lib/use-catalog';
import { StatusBadgeText, asciiDigits } from '../../components/setup-ui';

type Scope = 'salon' | 'staff' | 'service' | 'both';
const scopeOf = (r: CommissionRule): Scope => (r.staff_id && r.service_id ? 'both' : r.staff_id ? 'staff' : r.service_id ? 'service' : 'salon');
const RANK: Record<Scope, number> = { both: 0, staff: 1, service: 2, salon: 3 };

/** Commission rules (decision #5): Barber+Service → Barber → Service → Salon. The amount is snapshotted on each invoice. */
export default function Commissions() {
  const { t, lang } = useI18n();
  const theme = useTheme();
  const s = useSession();
  const qc = useQueryClient();
  const salonId = s.membership?.salon_id;
  const rules = useQuery({ queryKey: ['commission-rules', salonId], queryFn: () => api.commissions.rules() });
  const staff = useQuery({ queryKey: ['staff', salonId, 'all'], queryFn: () => api.staff.list() });
  const services = useQuery({ queryKey: ['services', salonId, 'all'], queryFn: api.services.all });
  const today = cairoDate();

  const end = useMutation({
    mutationFn: (r: CommissionRule) => api.commissions.endRule(r.id, r.effective_from.slice(0, 10) > today ? { is_active: false } : { effective_to: today }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['commission-rules'] }),
  });

  if (rules.isLoading) return <Loading />;
  if (rules.error) return <ErrorView error={rules.error} onRetry={rules.refetch} />;
  const staffName = (id: string | null) => staff.data?.find((x) => x.id === id)?.display_name ?? '—';
  const serviceName = (id: string | null) => { const x = services.data?.find((v) => v.id === id); return x ? svcName(x, lang) : '—'; };
  const day = (d: string | null) => (d ? d.slice(0, 10) : null);
  const live = (r: CommissionRule) => r.is_active && (!r.effective_to || day(r.effective_to)! >= today);
  const shortDate = (d: string) => formatDate(`${day(d)}T12:00:00Z`, lang, { day: 'numeric', month: 'short', year: 'numeric' });
  const sorted = [...(rules.data ?? [])].sort((a, b) => Number(live(b)) - Number(live(a)) || RANK[scopeOf(a)] - RANK[scopeOf(b)]);

  return (
    <Screen>
      <Text variant="caption" muted>{t('com.priority')}</Text>
      <NewRule onCreated={() => qc.invalidateQueries({ queryKey: ['commission-rules'] })} />
      <Section title={t('com.rules')}>
        {!sorted.length ? <EmptyState icon="pie-chart-outline" title={t('com.empty')} body={t('com.emptyBody')} /> : null}
        {sorted.map((r) => {
          const sc = scopeOf(r);
          const who = sc === 'salon' ? t('com.scope.salon') : sc === 'staff' ? staffName(r.staff_id) : sc === 'service' ? serviceName(r.service_id) : `${staffName(r.staff_id)} · ${serviceName(r.service_id)}`;
          const value = r.calculation_type === 'percentage' ? `${Number(r.value)}%` : formatMoney(r.value, lang);
          return (
            <Card key={r.id}>
              <Row style={{ justifyContent: 'space-between' }}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text bold muted={!live(r)}>{who}</Text>
                  <Text variant="caption" muted>
                    {t(`com.scope.${sc}`)} · {t(`com.basis.${r.calculation_basis}`)} · {t('com.since', { d: shortDate(r.effective_from) })}{r.effective_to ? ` · ${t('com.until', { d: shortDate(r.effective_to) })}` : ''}
                  </Text>
                  {!live(r) ? <StatusBadgeText label={t('com.ended')} /> : null}
                </View>
                <Text variant="title" color={live(r) ? theme.colors.primary : theme.colors.textMuted}>{value}</Text>
              </Row>
              {live(r) ? (
                <Button title={t('com.end')} variant="ghost" loading={end.isPending && end.variables?.id === r.id} onPress={async () => {
                  if (await confirmAction(t('com.end'), t('com.endConfirm'), { ok: t('common.confirm'), cancel: t('common.cancel') })) end.mutate(r);
                }} />
              ) : null}
            </Card>
          );
        })}
      </Section>
    </Screen>
  );
}

function NewRule({ onCreated }: { onCreated: () => void }) {
  const { t, lang } = useI18n();
  const theme = useTheme();
  const s = useSession();
  const salonId = s.membership?.salon_id;
  const staff = useQuery({ queryKey: ['staff', salonId, 'all'], queryFn: () => api.staff.list() });
  const services = useQuery({ queryKey: ['services', salonId, 'all'], queryFn: api.services.all });
  const [open, setOpen] = useState(false);
  const [scope, setScope] = useState<Scope>('salon');
  const [staffId, setStaffId] = useState<string>();
  const [serviceId, setServiceId] = useState<string>();
  const [type, setType] = useState<'percentage' | 'fixed'>('percentage');
  const [basis, setBasis] = useState<'after_discount' | 'before_discount'>('after_discount');
  const [value, setValue] = useState('');
  const [from, setFrom] = useState(cairoDate());
  const [error, setError] = useState<string | null>(null);

  const m = useMutation({
    mutationFn: () => api.commissions.createRule({
      staff_id: scope === 'staff' || scope === 'both' ? staffId : undefined,
      service_id: scope === 'service' || scope === 'both' ? serviceId : undefined,
      calculation_type: type, calculation_basis: basis, value: asciiDigits(value), effective_from: asciiDigits(from),
    }),
    onSuccess: () => { haptic.success(); setOpen(false); setValue(''); onCreated(); },
    onError: (e) => { haptic.warning(); setError(errorMessage(e, t)); },
  });
  const submit = () => {
    setError(null);
    const val = asciiDigits(value);
    if (!/^\d{1,10}(\.\d{1,2})?$/.test(val) || (type === 'percentage' && +val > 100)) return setError(t('com.invalidValue'));
    if ((scope === 'staff' || scope === 'both') && !staffId) return setError(t('com.pickStaff'));
    if ((scope === 'service' || scope === 'both') && !serviceId) return setError(t('com.pickService'));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(asciiDigits(from))) return setError(t('barber.invalidDate'));
    m.mutate();
  };

  if (!open) return <Button title={t('com.new')} onPress={() => setOpen(true)} testID="rule-new" />;
  return (
    <Card>
      <Text bold>{t('com.scope')}</Text>
      <Choice options={(['salon', 'staff', 'service', 'both'] as const).map((x) => ({ value: x, label: t(`com.scope.${x}`) }))} value={scope} onChange={setScope} />
      {scope === 'staff' || scope === 'both' ? (
        <Choice options={(staff.data ?? []).filter((x) => x.status === 'active').map((x) => ({ value: x.id, label: x.display_name }))} value={staffId} onChange={setStaffId} />
      ) : null}
      {scope === 'service' || scope === 'both' ? (
        <Choice options={(services.data ?? []).filter((x) => x.is_active).map((x) => ({ value: x.id, label: svcName(x, lang) }))} value={serviceId} onChange={setServiceId} />
      ) : null}
      <Text bold>{t('com.type')}</Text>
      <Choice options={(['percentage', 'fixed'] as const).map((x) => ({ value: x, label: t(`com.type.${x}`) }))} value={type} onChange={setType} />
      <Row style={{ alignItems: 'flex-start' }}>
        <View style={{ flex: 1 }}><Input label={t('com.value')} value={value} onChangeText={setValue} keyboardType="decimal-pad" testID="rule-value" /></View>
        <View style={{ flex: 1 }}><Input label={t('com.from')} value={from} onChangeText={setFrom} /></View>
      </Row>
      <Text bold>{t('com.basis')}</Text>
      <Choice options={(['after_discount', 'before_discount'] as const).map((x) => ({ value: x, label: t(`com.basis.${x}`) }))} value={basis} onChange={setBasis} />
      {error ? <Text color={theme.colors.danger} testID="error">{error}</Text> : null}
      <Row>
        <View style={{ flex: 1 }}><Button title={t('common.cancel')} variant="ghost" onPress={() => setOpen(false)} /></View>
        <View style={{ flex: 2 }}><Button title={t('common.save')} onPress={submit} loading={m.isPending} testID="rule-save" /></View>
      </Row>
    </Card>
  );
}
