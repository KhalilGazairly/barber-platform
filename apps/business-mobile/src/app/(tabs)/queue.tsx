import { useState } from 'react';
import { Alert, FlatList, Modal, RefreshControl, View } from 'react-native';
import { router } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { QueueEntry } from '@barber/api-client';
import { PERMISSIONS } from '@barber/shared-types';
import {
  Button, Card, Chip, Empty, ErrorView, Input, Loading, Row, Screen, Section, StatusBadge, Text,
  errorMessage, formatNumber, toE164, useI18n, useTheme,
} from '@barber/mobile-core';
import { api } from '../../lib/api';
import { useBranchQueueSocket } from '../../lib/queue-socket';
import { useSession } from '../../lib/session';
import { svcName, useServices, useStaff } from '../../lib/use-catalog';

type Action = 'call' | 'start' | 'complete' | 'skip' | 'cancel';
const NEXT: Record<string, Action[]> = { waiting: ['call', 'start', 'skip', 'cancel'], called: ['start', 'skip', 'cancel'], serving: ['complete'] };

export default function QueueBoard() {
  const { t, lang } = useI18n();
  const theme = useTheme();
  const s = useSession();
  const qc = useQueryClient();
  const staff = useStaff(s.branchId);
  const [adding, setAdding] = useState(false);
  const [assigning, setAssigning] = useState<QueueEntry | null>(null);
  const q = useQuery({ queryKey: ['queue', s.branchId], queryFn: () => api.queue.current(s.branchId!), refetchInterval: 30_000 });
  const live = useBranchQueueSocket(s.membership?.salon_id, s.branchId, () => { void q.refetch(); });
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['queue', s.branchId] }); };

  const checkout = useMutation({
    mutationFn: (e: QueueEntry) => api.pos.create({ branch_id: e.branch_id, queue_entry_id: e.id }),
    onSuccess: (inv) => router.push(`/invoice/${inv.id}`),
    onError: (e) => Alert.alert(errorMessage(e, t)),
  });
  const act = useMutation({
    mutationFn: ({ e, action }: { e: QueueEntry; action: Action }) => api.queue.action(e.id, action),
    onSuccess: (entry, { action }) => {
      refresh();
      if (action === 'complete' && s.can(PERMISSIONS.POS_MANAGE)) {
        Alert.alert(t('queue.complete'), entry.customer?.full_name ?? '', [
          { text: t('common.back'), style: 'cancel' },
          { text: t('queue.checkout'), onPress: () => checkout.mutate(entry) },
        ]);
      }
    },
    onError: (e) => Alert.alert(errorMessage(e, t)),
  });
  const setStatus = useMutation({
    mutationFn: (status: 'open' | 'paused' | 'closed') => api.queue.update(q.data!.id!, { status }),
    onSuccess: refresh,
    onError: (e) => Alert.alert(errorMessage(e, t)),
  });
  const assign = useMutation({
    mutationFn: ({ e, staffId }: { e: QueueEntry; staffId: string }) => api.queue.assign(e.id, staffId),
    onSuccess: () => { setAssigning(null); refresh(); },
    onError: (e) => Alert.alert(errorMessage(e, t)),
  });

  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorView error={q.error} onRetry={q.refetch} />;
  const queue = q.data;
  const canManage = s.can(PERMISSIONS.QUEUE_MANAGE);
  const canServe = canManage || s.can(PERMISSIONS.QUEUE_SERVE);
  const statusKey = { open: 'queue.open', paused: 'queue.paused', closed: 'queue.closed', not_opened: 'queue.notOpened' }[queue.status];

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.background }}>
      <Row style={{ padding: 12, justifyContent: 'space-between', alignItems: 'center' }}>
        <Text bold>{t(statusKey)}{live ? ` · ● ${t('queue.live')}` : ''}</Text>
        {canManage && queue.id ? (
          <Row>
            {queue.status === 'open' ? <Chip label={t('queue.pause')} onPress={() => setStatus.mutate('paused')} /> : null}
            {queue.status !== 'open' ? <Chip label={t('queue.resume')} onPress={() => setStatus.mutate('open')} /> : null}
            {queue.status !== 'closed' ? <Chip label={t('queue.close')} onPress={() => Alert.alert(t('queue.close'), '', [
              { text: t('common.back'), style: 'cancel' }, { text: t('common.confirm'), style: 'destructive', onPress: () => setStatus.mutate('closed') },
            ])} /> : null}
          </Row>
        ) : null}
      </Row>
      {s.can(PERMISSIONS.QUEUE_MANAGE) && queue.status !== 'closed' && queue.status !== 'paused'
        ? <View style={{ paddingHorizontal: 12 }}><Button title={t('queue.add')} onPress={() => setAdding(true)} testID="add-walkin" /></View> : null}

      <FlatList
        data={queue.entries}
        keyExtractor={(e) => e.id}
        contentContainerStyle={{ padding: 12, gap: 10 }}
        refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => { void q.refetch(); }} />}
        ListEmptyComponent={<Empty />}
        renderItem={({ item: e }) => (
          <Card>
            <Row style={{ justifyContent: 'space-between' }}>
              <Text variant="title">#{formatNumber(e.ticket_number, lang)} · {e.customer?.full_name}</Text>
              <StatusBadge status={e.status} />
            </Row>
            <Text muted>{e.services_snapshot.map((x) => (lang === 'en' && x.name_en) || x.name_ar).join('، ')}</Text>
            <Row style={{ justifyContent: 'space-between' }}>
              <Text>{e.assigned_staff?.display_name ?? t('queue.unassigned')}</Text>
              {e.status === 'waiting' && e.estimated_wait_minutes != null ? <Text muted>{t('queue.wait', { n: formatNumber(e.estimated_wait_minutes, lang) })}</Text> : null}
            </Row>
            <Row wrap>
              {canServe ? (NEXT[e.status] ?? []).filter((a) => a !== 'cancel' || canManage).map((action) => (
                <Chip key={action} label={t(`queue.${action}`)} onPress={() => act.mutate({ e, action })} />
              )) : null}
              {s.can(PERMISSIONS.QUEUE_MANAGE) && e.status !== 'serving' ? <Chip label={t('queue.assign')} onPress={() => setAssigning(e)} /> : null}
            </Row>
          </Card>
        )}
      />

      <Modal visible={!!assigning} animationType="slide" onRequestClose={() => setAssigning(null)}>
        <Screen>
          <Section title={t('queue.assign')}>
            {(staff.data ?? []).filter((b) => b.status === 'active').map((b) => (
              <Card key={b.id} selected={b.id === assigning?.assigned_staff?.id} onPress={() => assigning && assign.mutate({ e: assigning, staffId: b.id })}>
                <Text bold>{b.display_name}</Text>
              </Card>
            ))}
          </Section>
          <Button variant="ghost" title={t('common.back')} onPress={() => setAssigning(null)} />
        </Screen>
      </Modal>

      <Modal visible={adding} animationType="slide" onRequestClose={() => setAdding(false)}>
        <AddWalkIn onDone={() => { setAdding(false); refresh(); }} />
      </Modal>
    </View>
  );
}

/** Walk-in form: search an existing customer or enter a guest's name and phone. */
function AddWalkIn({ onDone }: { onDone: () => void }) {
  const { t, lang } = useI18n();
  const s = useSession();
  const services = useServices(s.branchId);
  const staff = useStaff(s.branchId);
  const [search, setSearch] = useState('');
  const [customer, setCustomer] = useState<{ id: string; full_name: string } | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [serviceIds, setServiceIds] = useState<string[]>([]);
  const [staffId, setStaffId] = useState<string | undefined>();
  const found = useQuery({
    queryKey: ['customers', 'search', search],
    queryFn: () => api.customers.list({ search, page_size: 5 }),
    enabled: search.trim().length >= 3 && !customer,
  });
  const join = useMutation({
    mutationFn: () => api.queue.join({
      branch_id: s.branchId!, service_ids: serviceIds, requested_staff_id: staffId,
      ...(customer ? { customer_id: customer.id } : { guest: { full_name: name.trim(), phone: toE164(phone)! } }),
    }),
    onSuccess: onDone,
    onError: (e) => Alert.alert(errorMessage(e, t)),
  });
  const valid = serviceIds.length > 0 && (customer || (name.trim().length >= 2 && !!toE164(phone)));
  const activeStaff = (staff.data ?? []).filter((b) => b.status === 'active');

  return (
    <Screen>
      {customer ? (
        <Card selected onPress={() => setCustomer(null)}><Text bold>{customer.full_name}</Text></Card>
      ) : (
        <>
          <Input label={t('cust.search')} value={search} onChangeText={setSearch} />
          {found.data?.items.map((c) => (
            <Card key={c.id} onPress={() => setCustomer(c)}><Text bold>{c.full_name}</Text><Text muted>{c.phone_normalized}</Text></Card>
          ))}
          <Input label={t('queue.guestName')} value={name} onChangeText={setName} />
          <Input label={t('queue.guestPhone')} value={phone} onChangeText={setPhone} keyboardType="phone-pad" />
        </>
      )}
      <Section title={t('inv.addService')}>
        <Row wrap>
          {(services.data ?? []).filter((x) => x.is_active).map((x) => (
            <Chip key={x.id} label={svcName(x, lang)} selected={serviceIds.includes(x.id)}
              onPress={() => setServiceIds((cur) => (cur.includes(x.id) ? cur.filter((i) => i !== x.id) : [...cur, x.id]))} />
          ))}
        </Row>
      </Section>
      <Section title={t('tab.queue')}>
        <Row wrap>
          <Chip label={t('queue.auto')} selected={!staffId} onPress={() => setStaffId(undefined)} />
          {activeStaff.map((b) => <Chip key={b.id} label={b.display_name} selected={b.id === staffId} onPress={() => setStaffId(b.id)} />)}
        </Row>
      </Section>
      <Button title={t('queue.add')} disabled={!valid} loading={join.isPending} onPress={() => join.mutate()} />
      <Button variant="ghost" title={t('common.back')} onPress={onDone} />
    </Screen>
  );
}
