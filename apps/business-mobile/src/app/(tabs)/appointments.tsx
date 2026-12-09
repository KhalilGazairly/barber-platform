import { useState } from 'react';
import { Alert, FlatList, RefreshControl, View } from 'react-native';
import { router } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Appointment } from '@barber/api-client';
import { PERMISSIONS } from '@barber/shared-types';
import { Button, Card, Chip, Empty, ErrorView, Loading, Row, StatusBadge, Text, cairoDate, cairoDayRange, errorMessage, formatMoney, formatTime, useI18n, useTheme } from '@barber/mobile-core';
import { api } from '../../lib/api';
import { useSession } from '../../lib/session';

type Action = 'confirm' | 'check-in' | 'start' | 'complete' | 'cancel' | 'no-show';

/** Which actions make sense from each status (mirrors the API's state machine; the API stays the authority). */
const NEXT: Record<string, Action[]> = {
  pending: ['confirm', 'cancel'],
  confirmed: ['check-in', 'start', 'no-show', 'cancel'],
  checked_in: ['start', 'cancel'],
  in_progress: ['complete'],
};
const LABEL: Record<Action, string> = { confirm: 'appt.confirm', 'check-in': 'appt.checkIn', start: 'appt.start', complete: 'appt.complete', cancel: 'appt.cancel', 'no-show': 'appt.noShow' };

export default function Appointments() {
  const { t, lang } = useI18n();
  const theme = useTheme();
  const s = useSession();
  const qc = useQueryClient();
  const [offset, setOffset] = useState(0);
  const day = cairoDate(offset);
  const range = cairoDayRange(day);
  const q = useQuery({
    queryKey: ['appointments', s.branchId, day],
    queryFn: () => api.appointments.list({ ...range, branch_id: s.branchId!, page_size: 100 }),
    refetchInterval: 60_000,
  });

  const act = useMutation({
    mutationFn: ({ a, action }: { a: Appointment; action: Action }) => api.appointments.action(a.id, action),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['appointments'] }); void qc.invalidateQueries({ queryKey: ['dashboard'] }); },
    onError: (e) => Alert.alert(errorMessage(e, t)),
  });
  const checkout = useMutation({
    mutationFn: (a: Appointment) => api.appointments.checkout(a.id),
    onSuccess: (inv) => router.push(`/invoice/${inv.id}`),
    onError: (e) => Alert.alert(errorMessage(e, t)),
  });

  const canManage = s.can(PERMISSIONS.APPOINTMENTS_MANAGE);
  const canServe = canManage || s.can(PERMISSIONS.APPOINTMENTS_SERVE);
  const allowed = (a: Action) => (a === 'start' || a === 'complete' ? canServe : canManage);
  const run = (a: Appointment, action: Action) => {
    if (action === 'cancel' || action === 'no-show') {
      Alert.alert(t(LABEL[action]), a.customer?.full_name ?? '', [
        { text: t('common.back'), style: 'cancel' },
        { text: t('common.confirm'), style: 'destructive', onPress: () => act.mutate({ a, action }) },
      ]);
    } else act.mutate({ a, action });
  };

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.background }}>
      <Row style={{ padding: 12 }}>
        {[0, 1, 2].map((o) => (
          <Chip key={o} selected={o === offset} onPress={() => setOffset(o)}
            label={o === 0 ? t('appt.today') : o === 1 ? t('appt.tomorrow') : cairoDate(o).slice(5)} />
        ))}
      </Row>
      {q.isLoading ? <Loading /> : q.error ? <ErrorView error={q.error} onRetry={q.refetch} /> : (
        <FlatList
          data={q.data?.items ?? []}
          keyExtractor={(a) => a.id}
          contentContainerStyle={{ padding: 12, gap: 10 }}
          refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => { void q.refetch(); }} />}
          ListEmptyComponent={<Empty />}
          renderItem={({ item: a }) => (
            <Card>
              <Row style={{ justifyContent: 'space-between' }}>
                <Text variant="title">{formatTime(a.starts_at, lang)}</Text>
                <StatusBadge status={a.status} />
              </Row>
              <Text bold>{a.customer?.full_name}</Text>
              <Text muted>{a.staff.display_name} · {a.items.map((i) => (lang === 'en' && i.service_name_en_snapshot) || i.service_name_ar_snapshot).join('، ')}</Text>
              <Text muted>{formatMoney(a.subtotal, lang)}</Text>
              <Row wrap>
                {(NEXT[a.status] ?? []).filter(allowed).map((action) => (
                  <Chip key={action} label={t(LABEL[action])} onPress={() => run(a, action)} />
                ))}
              </Row>
              {a.status === 'completed' && s.can(PERMISSIONS.POS_MANAGE)
                ? <Button variant="secondary" title={t('appt.checkout')} loading={checkout.isPending && checkout.variables?.id === a.id} onPress={() => checkout.mutate(a)} />
                : null}
            </Card>
          )}
        />
      )}
    </View>
  );
}
