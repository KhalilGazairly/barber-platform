import { useEffect, useRef } from 'react';
import { Alert, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Animated, {
  FadeIn, FadeOut, LinearTransition, useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withSequence, withTiming,
} from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';
import { palette } from '@barber/design-system';
import {
  Avatar, Button, Card, ErrorView, Loading, Row, Screen, StatusBadge, StripeBand, Text,
  errorMessage, font, formatNumber, haptic, useCountUp, useI18n, useTheme,
} from '@barber/mobile-core';
import { api } from '../../lib/api';
import { useQueueEntrySocket } from '../../lib/queue-socket';
import { Perforation } from '../../components/visit';

const ACTIVE = ['waiting', 'called', 'serving'];
const MAX_SEATS = 8;

/** A softly pulsing dot: shows the ticket is receiving live updates. */
function LiveDot({ color }: { color: string }) {
  const reduce = useReducedMotion();
  const o = useSharedValue(1);
  useEffect(() => {
    if (!reduce) o.value = withRepeat(withSequence(withTiming(0.25, { duration: 700 }), withTiming(1, { duration: 700 })), -1);
  }, [reduce, o]);
  const style = useAnimatedStyle(() => ({ opacity: o.value }));
  return <Animated.View style={[{ width: 8, height: 8, borderRadius: 4, backgroundColor: color }, style]} />;
}

/**
 * The line in front of the customer: the chair, one seat per person ahead, then "you".
 * Seats leave with a fade when someone is served, so progress is visible.
 */
function Line({ ahead }: { ahead: number }) {
  const { t, lang } = useI18n();
  const theme = useTheme();
  const shown = Math.min(ahead, MAX_SEATS);
  return (
    <Row wrap style={{ gap: 6, alignItems: 'center' }}>
      <View style={{ alignItems: 'center', gap: 2 }}>
        <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: palette.ink, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="cut" size={18} color={palette.brass} />
        </View>
        <Text variant="caption" muted>{t('queue.chair')}</Text>
      </View>
      {Array.from({ length: shown }, (_, i) => (
        <Animated.View key={i} entering={FadeIn} exiting={FadeOut} layout={LinearTransition} style={{ alignItems: 'center', paddingBottom: 18 }}>
          <Ionicons name="person" size={22} color={theme.colors.textMuted} />
        </Animated.View>
      ))}
      {ahead > MAX_SEATS ? <Text muted style={{ paddingBottom: 18 }}>+{formatNumber(ahead - MAX_SEATS, lang)}</Text> : null}
      <Animated.View layout={LinearTransition} style={{ alignItems: 'center', gap: 2 }}>
        <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: palette.brass, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="person" size={20} color={palette.ink} />
        </View>
        <Text variant="caption" bold>{t('queue.you')}</Text>
      </Animated.View>
    </Row>
  );
}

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
  const ticket = useCountUp(q.data?.ticket_number ?? 0, 900);

  // A buzz when the barber calls this ticket.
  const lastStatus = useRef<string | undefined>(undefined);
  useEffect(() => {
    const s = q.data?.status;
    if (s === 'called' && lastStatus.current && lastStatus.current !== 'called') haptic.success();
    lastStatus.current = s;
  }, [q.data?.status]);

  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorView error={q.error} onRetry={q.refetch} />;
  const e = q.data;
  const called = e.status === 'called';
  const paper = called ? palette.ink : theme.colors.surface;
  const ink = called ? palette.paper : theme.colors.text;

  return (
    <Screen>
      {/* The paper ticket */}
      <Animated.View layout={LinearTransition} style={{ backgroundColor: paper, borderRadius: theme.radius.lg, borderWidth: called ? 0 : 1, borderColor: theme.colors.border }}>
        <View style={{ borderTopLeftRadius: theme.radius.lg, borderTopRightRadius: theme.radius.lg, overflow: 'hidden' }}><StripeBand height={12} /></View>
        <View style={{ padding: theme.spacing.lg, gap: theme.spacing.sm }}>
          <Row style={{ justifyContent: 'space-between' }}>
            <Text color={called ? palette.brassLight : theme.colors.textMuted}>{t('queue.yourTicket')}</Text>
            <StatusBadge status={e.status} />
          </Row>
          <Text testID="ticket" color={called ? palette.brass : ink} style={{ fontSize: 88, lineHeight: 120, textAlign: 'center', ...font('bold') }}>
            {formatNumber(ticket, lang)}
          </Text>
          {called ? <Text variant="title" color={palette.brass} style={{ textAlign: 'center' }}>{t('queue.yourTurn')}</Text> : null}
          {live ? (
            <Row style={{ gap: 6, justifyContent: 'center' }}>
              <LiveDot color={palette.success} />
              <Text variant="caption" color={called ? palette.cloud : theme.colors.textMuted}>{t('queue.live')}</Text>
            </Row>
          ) : null}

          {e.status === 'waiting' ? (
            <>
              <Perforation background={theme.colors.background} />
              <Text variant="title">{t('queue.ahead', { n: formatNumber(e.people_ahead, lang) })}</Text>
              <Line ahead={e.people_ahead} />
              {e.estimated_wait_minutes != null ? (
                <Row style={{ gap: 6 }}>
                  <Ionicons name="time-outline" size={18} color={theme.colors.textMuted} />
                  <Text muted>{t('queue.eta', { n: formatNumber(e.estimated_wait_minutes, lang) })}</Text>
                </Row>
              ) : null}
            </>
          ) : null}
        </View>
      </Animated.View>

      {e.assigned_staff ? (
        <Card>
          <Row style={{ gap: theme.spacing.md }}>
            <Avatar name={e.assigned_staff.display_name} size={44} />
            <Text>{t('queue.barber', { name: e.assigned_staff.display_name })}</Text>
          </Row>
        </Card>
      ) : null}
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
