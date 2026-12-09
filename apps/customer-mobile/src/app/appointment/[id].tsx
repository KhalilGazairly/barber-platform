import { useState } from 'react';
import { Alert } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, Chip, ErrorView, Input, Loading, Row, Screen, Section, StatusBadge, Text, errorMessage, formatDate, formatMoney, formatTime, useI18n } from '@barber/mobile-core';
import { api } from '../../lib/api';
import { useSalonProfile } from '../../lib/use-salon';

export default function AppointmentDetails() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t, lang } = useI18n();
  const qc = useQueryClient();
  const salon = useSalonProfile();
  const q = useQuery({ queryKey: ['appointment', id], queryFn: () => api.booking.get(id) });
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');

  const invalidate = () => { void qc.invalidateQueries({ queryKey: ['appointment', id] }); void qc.invalidateQueries({ queryKey: ['appointments'] }); };
  const cancel = useMutation({ mutationFn: () => api.booking.cancel(id), onSuccess: invalidate, onError: (e) => Alert.alert(errorMessage(e, t)) });
  const review = useMutation({
    mutationFn: () => api.booking.review(id, { rating, comment: comment.trim() || undefined }),
    onSuccess: () => { Alert.alert(t('appt.reviewSent')); router.back(); },
    onError: (e) => Alert.alert(errorMessage(e, t)),
  });

  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorView error={q.error} onRetry={q.refetch} />;
  const a = q.data;
  const notice = salon.data?.cancellation_notice_minutes ?? 0;
  const cancellable = (a.status === 'pending' || a.status === 'confirmed') && new Date(a.starts_at).getTime() - Date.now() > notice * 60_000;

  return (
    <Screen>
      <Card>
        <Row style={{ justifyContent: 'space-between' }}>
          <Text variant="title">{formatTime(a.starts_at, lang)}</Text>
          <StatusBadge status={a.status} />
        </Row>
        <Text>{formatDate(a.starts_at, lang)}</Text>
        <Text muted>{t('appt.with', { name: a.staff.display_name })}{a.branch ? ` · ${a.branch.name}` : ''}</Text>
      </Card>
      <Card>
        {a.items.map((i) => (
          <Row key={i.id} style={{ justifyContent: 'space-between' }}>
            <Text>{(lang === 'en' && i.service_name_en_snapshot) || i.service_name_ar_snapshot}</Text>
            <Text>{formatMoney(i.price_snapshot, lang)}</Text>
          </Row>
        ))}
        <Row style={{ justifyContent: 'space-between' }}>
          <Text bold>{t('book.total')}</Text>
          <Text bold>{formatMoney(a.subtotal, lang)}</Text>
        </Row>
      </Card>
      {a.customer_note ? <Text muted>{a.customer_note}</Text> : null}

      {cancellable ? (
        <>
          {notice ? <Text muted>{t('appt.cancelWindow', { n: notice })}</Text> : null}
          <Button variant="danger" title={t('appt.cancel')} loading={cancel.isPending} onPress={() => Alert.alert(t('appt.cancel'), t('appt.cancelConfirm'), [
            { text: t('common.back'), style: 'cancel' },
            { text: t('common.confirm'), style: 'destructive', onPress: () => cancel.mutate() },
          ])} />
        </>
      ) : null}

      {a.status === 'completed' ? (
        <Section title={t('appt.review')}>
          <Row>{[1, 2, 3, 4, 5].map((n) => <Chip key={n} label={'★'.repeat(n)} selected={rating === n} onPress={() => setRating(n)} />)}</Row>
          <Input label={t('appt.comment')} value={comment} onChangeText={setComment} maxLength={1000} multiline />
          <Button title={t('common.save')} disabled={!rating} loading={review.isPending} onPress={() => review.mutate()} />
        </Section>
      ) : null}
    </Screen>
  );
}
