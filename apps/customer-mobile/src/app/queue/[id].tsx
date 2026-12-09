import { Alert } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, ErrorView, Loading, Screen, StatusBadge, Text, errorMessage, formatNumber, useI18n, useTheme } from '@barber/mobile-core';
import { api } from '../../lib/api';
import { useQueueEntrySocket } from '../../lib/queue-socket';

const ACTIVE = ['waiting', 'called', 'serving'];

export default function QueueTicket() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t, lang } = useI18n();
  const theme = useTheme();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['queue', 'entry', id], queryFn: () => api.queue.get(id), refetchInterval: (s) => (s.state.data && !ACTIVE.includes(s.state.data.status) ? false : 20_000) });
  const live = useQueueEntrySocket(id, () => { void q.refetch(); });
  const leave = useMutation({
    mutationFn: () => api.queue.cancel(id),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['queue'] }); router.back(); },
    onError: (e) => Alert.alert(errorMessage(e, t)),
  });

  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorView error={q.error} onRetry={q.refetch} />;
  const e = q.data;
  const called = e.status === 'called';

  return (
    <Screen>
      <Card style={called ? { borderColor: theme.colors.primary, borderWidth: 2 } : undefined}>
        <Text muted>{t('queue.ticket', { n: '' })}</Text>
        <Text variant="display" testID="ticket">{formatNumber(e.ticket_number, lang)}</Text>
        <StatusBadge status={e.status} />
        {live ? <Text muted variant="caption">● {t('queue.live')}</Text> : null}
      </Card>
      {called ? <Text variant="title" color={theme.colors.primary}>{t('queue.yourTurn')}</Text> : null}
      {e.status === 'waiting' ? (
        <Card>
          <Text variant="title">{t('queue.ahead', { n: formatNumber(e.people_ahead, lang) })}</Text>
          {e.estimated_wait_minutes != null ? <Text>{t('queue.eta', { n: formatNumber(e.estimated_wait_minutes, lang) })}</Text> : null}
        </Card>
      ) : null}
      {e.assigned_staff ? <Text>{t('queue.barber', { name: e.assigned_staff.display_name })}</Text> : null}
      <Text muted>{e.services.map((s) => (lang === 'en' && s.name_en) || s.name_ar).join('، ')}</Text>
      {e.status === 'waiting' ? (
        <Button variant="danger" title={t('queue.leave')} loading={leave.isPending} onPress={() => Alert.alert(t('queue.leave'), '', [
          { text: t('common.back'), style: 'cancel' },
          { text: t('common.confirm'), style: 'destructive', onPress: () => leave.mutate() },
        ])} />
      ) : null}
    </Screen>
  );
}
