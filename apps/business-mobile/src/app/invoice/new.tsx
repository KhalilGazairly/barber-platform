import { useState } from 'react';
import { Alert } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useMutation } from '@tanstack/react-query';
import { Button, Card, Chip, Row, Screen, Section, Text, errorMessage, formatMoney, useI18n } from '@barber/mobile-core';
import { api } from '../../lib/api';
import { useSession } from '../../lib/session';
import { svcName, useServices, useStaff } from '../../lib/use-catalog';

/** Quick sale: choose services (and the barber who did them) and create a draft invoice. */
export default function NewInvoice() {
  const { customer_id, customer_name } = useLocalSearchParams<{ customer_id?: string; customer_name?: string }>();
  const { t, lang } = useI18n();
  const s = useSession();
  const services = useServices(s.branchId);
  const staff = useStaff(s.branchId);
  const [lines, setLines] = useState<{ service_id: string; staff_id?: string }[]>([]);
  const [staffId, setStaffId] = useState<string | undefined>();
  const price = (id: string) => { const x = services.data?.find((v) => v.id === id); return Number(x?.price ?? x?.default_price ?? 0); };

  const create = useMutation({
    mutationFn: () => api.pos.create({
      branch_id: s.branchId!, customer_id: customer_id || undefined,
      items: lines.map((l) => ({ item_type: 'service' as const, service_id: l.service_id, staff_id: l.staff_id })),
    }),
    onSuccess: (inv) => router.replace(`/invoice/${inv.id}`),
    onError: (e) => Alert.alert(errorMessage(e, t)),
  });

  return (
    <Screen>
      <Text variant="title">{customer_name || t('inv.walkIn')}</Text>
      <Section title={t('tab.queue')}>
        <Row wrap>{(staff.data ?? []).filter((b) => b.status === 'active').map((b) => (
          <Chip key={b.id} label={b.display_name} selected={b.id === staffId} onPress={() => setStaffId(b.id === staffId ? undefined : b.id)} />
        ))}</Row>
      </Section>
      <Section title={t('inv.addService')}>
        <Row wrap>{(services.data ?? []).filter((x) => x.is_active).map((x) => (
          <Chip key={x.id} label={`${svcName(x, lang)} · ${formatMoney(price(x.id), lang)}`} onPress={() => setLines((cur) => [...cur, { service_id: x.id, staff_id: staffId }])} />
        ))}</Row>
      </Section>
      <Section title={t('inv.items')}>
        {lines.map((l, i) => {
          const svc = services.data?.find((x) => x.id === l.service_id);
          return (
            <Card key={i} onPress={() => setLines((cur) => cur.filter((_, j) => j !== i))}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Text>{svc ? svcName(svc, lang) : ''}{l.staff_id ? ` · ${staff.data?.find((b) => b.id === l.staff_id)?.display_name ?? ''}` : ''}</Text>
                <Text bold>{formatMoney(price(l.service_id), lang)}</Text>
              </Row>
            </Card>
          );
        })}
        <Row style={{ justifyContent: 'space-between' }}>
          <Text bold>{t('inv.subtotal')}</Text>
          <Text bold>{formatMoney(lines.reduce((a, l) => a + price(l.service_id), 0), lang)}</Text>
        </Row>
      </Section>
      <Button title={t('inv.create')} disabled={!lines.length} loading={create.isPending} onPress={() => create.mutate()} testID="create-invoice" />
    </Screen>
  );
}
