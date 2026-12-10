import { useState } from 'react';
import { View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Button, Card, Chip, Choice, EmptyState, ErrorView, Figure, Input, Loading, Row, Screen, Section, SwitchRow, Text, errorMessage, formatMoney, haptic, useI18n, useTheme,
} from '@barber/mobile-core';
import type { MembershipPlan } from '@barber/api-client';
import { api } from '../../lib/api';
import { useSession } from '../../lib/session';
import { svcName } from '../../lib/use-catalog';
import { StatusBadgeText, asciiDigits } from '../../components/setup-ui';

/** Membership plans: a price, a period and the services included (a count, or unlimited). */
export default function Memberships() {
  const { t, lang } = useI18n();
  const theme = useTheme();
  const s = useSession();
  const qc = useQueryClient();
  const salonId = s.membership?.salon_id;
  const plans = useQuery({ queryKey: ['membership-plans', salonId, 'all'], queryFn: api.memberships.plans });
  const services = useQuery({ queryKey: ['services', salonId, 'all'], queryFn: api.services.all });
  const toggle = useMutation({
    mutationFn: (p: MembershipPlan) => api.memberships.setPlanActive(p.id, !p.is_active),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['membership-plans'] }),
  });
  const serviceName = (id: string) => { const x = services.data?.find((v) => v.id === id); return x ? svcName(x, lang) : ''; };

  if (plans.isLoading) return <Loading />;
  if (plans.error) return <ErrorView error={plans.error} onRetry={plans.refetch} />;
  return (
    <Screen>
      <NewPlan onCreated={() => qc.invalidateQueries({ queryKey: ['membership-plans'] })} />
      <Section title={t('mem.plans')}>
        {!plans.data?.length ? <EmptyState icon="card-outline" title={t('mem.empty')} body={t('mem.emptyBody')} /> : null}
        {(plans.data ?? []).map((p) => (
          <Card key={p.id}>
            <Row style={{ justifyContent: 'space-between' }}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text bold muted={!p.is_active}>{lang === 'en' && p.name_en ? p.name_en : p.name_ar}</Text>
                <Text variant="caption" muted>{t('mem.days', { n: p.duration_days })} · {t(`mem.billing.${p.billing_type}`)}</Text>
                {!p.is_active ? <StatusBadgeText label={t('setup.inactive')} /> : null}
              </View>
              <Figure size={20} color={theme.colors.primary} value={formatMoney(p.price, lang)} />
            </Row>
            <Row wrap>
              {p.membership_plan_items.map((i) => (
                <StatusBadgeText key={i.service_id} label={`${serviceName(i.service_id)} ${i.quantity ? t('mem.times', { n: i.quantity }) : `· ${t('mem.unlimited')}`}`} />
              ))}
            </Row>
            <SwitchRow label={p.is_active ? t('setup.active') : t('setup.inactive')} value={p.is_active} onValueChange={() => toggle.mutate(p)} />
          </Card>
        ))}
      </Section>
    </Screen>
  );
}

function NewPlan({ onCreated }: { onCreated: () => void }) {
  const { t, lang } = useI18n();
  const theme = useTheme();
  const s = useSession();
  const services = useQuery({ queryKey: ['services', s.membership?.salon_id, 'all'], queryFn: api.services.all });
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const [days, setDays] = useState('30');
  const [billing, setBilling] = useState<'one_time' | 'monthly'>('one_time');
  // service id → quantity text ('' = unlimited)
  const [items, setItems] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const m = useMutation({
    mutationFn: () => api.memberships.createPlan({
      name_ar: name.trim(), price: asciiDigits(price), duration_days: Number(asciiDigits(days)), billing_type: billing,
      items: Object.entries(items).map(([service_id, q]) => ({ service_id, quantity: asciiDigits(q) ? Number(asciiDigits(q)) : null })),
    }),
    onSuccess: () => { haptic.success(); setOpen(false); setName(''); setPrice(''); setItems({}); onCreated(); },
    onError: (e) => setError(errorMessage(e, t)),
  });
  const submit = () => {
    setError(null);
    const pr = asciiDigits(price), d = asciiDigits(days);
    const qtyOk = Object.values(items).every((q) => !asciiDigits(q) || (/^\d+$/.test(asciiDigits(q)) && +asciiDigits(q) >= 1 && +asciiDigits(q) <= 1000));
    if (!name.trim() || !/^\d{1,10}(\.\d{1,2})?$/.test(pr) || !/^\d+$/.test(d) || +d < 1 || +d > 3650 || !Object.keys(items).length || !qtyOk) return setError(t('mem.invalid'));
    m.mutate();
  };

  if (!open) return <Button title={t('mem.new')} onPress={() => setOpen(true)} testID="plan-new" />;
  return (
    <Card>
      <Input label={t('mem.name')} value={name} onChangeText={setName} testID="plan-name" />
      <Row style={{ alignItems: 'flex-start' }}>
        <View style={{ flex: 1 }}><Input label={t('mem.price')} value={price} onChangeText={setPrice} keyboardType="decimal-pad" testID="plan-price" /></View>
        <View style={{ flex: 1 }}><Input label={t('mem.duration')} value={days} onChangeText={setDays} keyboardType="number-pad" /></View>
      </Row>
      <Text variant="caption" muted>{t('mem.billing')}</Text>
      <Choice options={(['one_time', 'monthly'] as const).map((x) => ({ value: x, label: t(`mem.billing.${x}`) }))} value={billing} onChange={setBilling} />
      <Text variant="caption" muted>{t('mem.items')}</Text>
      <Row wrap>
        {(services.data ?? []).filter((x) => x.is_active).map((x) => (
          <Chip key={x.id} label={svcName(x, lang)} selected={x.id in items} onPress={() => setItems(({ [x.id]: had, ...rest }) => (had === undefined ? { ...rest, [x.id]: '4' } : rest))} />
        ))}
      </Row>
      {Object.entries(items).map(([sid, q]) => (
        <Row key={sid} style={{ alignItems: 'flex-end' }}>
          <View style={{ flex: 2 }}><Text>{svcName(services.data!.find((x) => x.id === sid)!, lang)}</Text></View>
          <View style={{ flex: 1 }}>
            <Input label={t('mem.qty')} value={q} placeholder={t('mem.unlimited')} keyboardType="number-pad" onChangeText={(v) => setItems((cur) => ({ ...cur, [sid]: v }))} />
          </View>
        </Row>
      ))}
      {error ? <Text color={theme.colors.danger}>{error}</Text> : null}
      <Row>
        <View style={{ flex: 1 }}><Button title={t('common.cancel')} variant="ghost" onPress={() => setOpen(false)} /></View>
        <View style={{ flex: 2 }}><Button title={t('common.save')} onPress={submit} loading={m.isPending} testID="plan-save" /></View>
      </Row>
    </Card>
  );
}
