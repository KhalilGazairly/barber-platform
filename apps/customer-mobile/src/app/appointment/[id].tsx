import { useState } from 'react';
import { Alert, View } from 'react-native';
import Animated, { FadeIn, ZoomIn } from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';
import { palette } from '@barber/design-system';
import { router, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Avatar, Button, Card, ErrorView, Input, Loading, PressableScale, Row, Screen, Section, StatusBadge, StripeBand, Text,
  errorMessage, formatDate, formatMoney, formatTime, haptic, useI18n, useTheme,
} from '@barber/mobile-core';
import { DateTile } from '../../components/visit';
import { api } from '../../lib/api';
import { useSalonProfile } from '../../lib/use-salon';

export default function AppointmentDetails() {
  const { id, booked } = useLocalSearchParams<{ id: string; booked?: string }>();
  const { t, lang } = useI18n();
  const theme = useTheme();
  const qc = useQueryClient();
  const salon = useSalonProfile();
  const q = useQuery({ queryKey: ['appointment', id], queryFn: () => api.booking.get(id) });
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');

  const invalidate = () => { void qc.invalidateQueries({ queryKey: ['appointment', id] }); void qc.invalidateQueries({ queryKey: ['appointments'] }); };
  const cancel = useMutation({ mutationFn: () => api.booking.cancel(id), onSuccess: invalidate, onError: (e) => Alert.alert(errorMessage(e, t)) });
  const review = useMutation({
    mutationFn: () => api.booking.review(id, { rating, comment: comment.trim() || undefined }),
    onSuccess: () => { haptic.success(); Alert.alert(t('appt.reviewSent')); router.back(); },
    onError: (e) => Alert.alert(errorMessage(e, t)),
  });

  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorView error={q.error} onRetry={q.refetch} />;
  const a = q.data;
  const notice = salon.data?.cancellation_notice_minutes ?? 0;
  const cancellable = (a.status === 'pending' || a.status === 'confirmed') && new Date(a.starts_at).getTime() - Date.now() > notice * 60_000;

  return (
    <Screen>
      {booked ? (
        // the confirmation moment: the check pops in once, right after booking
        <Animated.View entering={FadeIn.duration(250)} style={{ backgroundColor: palette.ink, borderRadius: theme.radius.lg, overflow: 'hidden' }}>
          <View style={{ alignItems: 'center', padding: theme.spacing.xl, gap: theme.spacing.sm }}>
            <Animated.View entering={ZoomIn.springify().damping(12).delay(120)}
              style={{ width: 72, height: 72, borderRadius: 36, backgroundColor: palette.brass, alignItems: 'center', justifyContent: 'center' }}>
              <Ionicons name="checkmark" size={44} color={palette.ink} />
            </Animated.View>
            <Text variant="headline" color={palette.paper} testID="booked">{t('book.doneTitle')}</Text>
            <Text color={palette.brassLight} style={{ textAlign: 'center' }}>
              {t('book.doneBody', { date: formatDate(a.starts_at, lang), time: formatTime(a.starts_at, lang) })}
            </Text>
          </View>
          <StripeBand height={10} />
        </Animated.View>
      ) : null}
      <Card>
        <Row style={{ gap: theme.spacing.md, alignItems: 'flex-start' }}>
          <DateTile iso={a.starts_at} size={64} />
          <View style={{ flex: 1, gap: 4 }}>
            <Text variant="title">{formatTime(a.starts_at, lang)}</Text>
            <Text muted>{formatDate(a.starts_at, lang)}</Text>
            {a.branch ? <Text variant="caption" muted>{a.branch.name}</Text> : null}
          </View>
          <StatusBadge status={a.status} />
        </Row>
        <Row style={{ gap: theme.spacing.sm, marginTop: theme.spacing.sm }}>
          <Avatar name={a.staff.display_name} uri={a.staff.photo_url} size={36} />
          <Text>{t('appt.with', { name: a.staff.display_name })}</Text>
        </Row>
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
          <Row style={{ gap: theme.spacing.sm }}>
            {[1, 2, 3, 4, 5].map((n) => (
              <PressableScale key={n} scaleTo={0.8} accessibilityRole="button" accessibilityLabel={`${n}`} accessibilityState={{ selected: rating === n }} onPress={() => setRating(n)}>
                <Ionicons name={n <= rating ? 'star' : 'star-outline'} size={36} color={n <= rating ? palette.brass : theme.colors.border} />
              </PressableScale>
            ))}
          </Row>
          <Input label={t('appt.comment')} value={comment} onChangeText={setComment} maxLength={1000} multiline />
          <Button title={t('common.save')} disabled={!rating} loading={review.isPending} onPress={() => review.mutate()} />
        </Section>
      ) : null}
    </Screen>
  );
}
