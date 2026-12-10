import { ScrollView, View } from 'react-native';
import { router } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';
import { palette } from '@barber/design-system';
import {
  Avatar, Card, Figure, IconTile, Loading, PressableScale, Row, SalonMark, Section, StatusBadge, StripeBand, Text, cairoOffsetMinutes, formatNumber, formatTime, useI18n, useTheme,
} from '@barber/mobile-core';
import { api } from '../../lib/api';
import { useSalonProfile, useStaff } from '../../lib/use-salon';
import { DateTile } from '../../components/visit';

const cairoHour = () => new Date(Date.now() + cairoOffsetMinutes(new Date()) * 60_000).getUTCHours();

export default function Home() {
  const { t, lang } = useI18n();
  const theme = useTheme();
  const salon = useSalonProfile();
  const staff = useStaff();
  const me = useQuery({ queryKey: ['me'], queryFn: api.me.get });
  const next = useQuery({ queryKey: ['appointments', 'upcoming'], queryFn: () => api.booking.list('upcoming') });
  const queue = useQuery({ queryKey: ['queue', 'active'], queryFn: api.queue.active, refetchInterval: 30_000 });
  const rewards = useQuery({ queryKey: ['loyalty', 'rewards'], queryFn: api.loyalty.rewards });

  if (salon.isLoading || me.isLoading) return <Loading />;
  const appt = next.data?.[0];
  const entry = queue.data?.[0];
  const rating = salon.data?.rating;
  const hour = cairoHour();
  const greeting = hour >= 5 && hour < 12 ? t('home.morning') : t('home.evening');
  const firstName = me.data?.full_name.split(' ')[0] ?? '';
  const canBook = salon.data?.allow_online_booking !== false;

  const r = rewards.data;
  const nextReward = r?.program_active ? [...r.rewards].sort((a, b) => a.points_cost - b.points_cost).find((x) => x.points_cost > r.balance) : undefined;
  const rewardName = nextReward ? ((lang === 'en' && nextReward.name_en) || nextReward.name_ar) : '';
  const progress = nextReward ? Math.min(1, r!.balance / nextReward.points_cost) : 1;

  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.colors.background }} contentContainerStyle={{ paddingBottom: theme.spacing.xxl }}>
      {/* Hero: the salon and a greeting, edged with pole stripes */}
      <View style={{ backgroundColor: palette.ink }}>
        <Animated.View entering={FadeInDown.duration(500)} style={{ padding: theme.spacing.lg, paddingTop: theme.spacing.md, gap: theme.spacing.md }}>
          <Row style={{ gap: theme.spacing.md }}>
            <SalonMark name={salon.data?.name ?? ''} uri={salon.data?.logo_url} size={52} />
            <View style={{ flex: 1 }}>
              <Text bold color={palette.paper} numberOfLines={1}>{salon.data?.name}</Text>
              {rating?.count ? (
                <Row style={{ gap: 4 }}>
                  <Ionicons name="star" size={14} color={palette.brass} />
                  <Text variant="caption" color={palette.brassLight}>
                    {t('home.reviews', { avg: formatNumber(Number((rating.average ?? 0).toFixed(1)), lang), count: formatNumber(rating.count, lang) })}
                  </Text>
                </Row>
              ) : null}
            </View>
          </Row>
          <View>
            <Text color={palette.brassLight}>{greeting}</Text>
            <Text variant="display" color={palette.paper} numberOfLines={1}>{firstName}</Text>
          </View>
        </Animated.View>
        <StripeBand height={10} />
      </View>

      <View style={{ padding: theme.spacing.lg, gap: theme.spacing.lg }}>
        {entry ? (
          <Card onPress={() => router.push(`/queue/${entry.id}`)} style={{ backgroundColor: palette.ink, borderColor: palette.ink }}>
            <Row style={{ gap: theme.spacing.md }}>
              <View style={{ alignItems: 'center', minWidth: 64 }}>
                <Text variant="caption" color={palette.brassLight}>{t('queue.yourTicket')}</Text>
                <Figure size={30} color={palette.brass} value={formatNumber(entry.ticket_number, lang)} />
              </View>
              <View style={{ flex: 1, gap: 4 }}>
                <Text bold color={palette.paper}>{t('home.inQueue')}</Text>
                <Text color={palette.cloud}>{t('queue.ahead', { n: formatNumber(entry.people_ahead, lang) })}</Text>
              </View>
              <Ionicons name={lang === 'ar' ? 'chevron-back' : 'chevron-forward'} size={20} color={palette.brass} />
            </Row>
          </Card>
        ) : null}

        {appt ? (
          <Section title={t('home.next')}>
            <Card onPress={() => router.push(`/appointment/${appt.id}`)}>
              <Row style={{ gap: theme.spacing.md, alignItems: 'flex-start' }}>
                <DateTile iso={appt.starts_at} size={60} />
                <View style={{ flex: 1, gap: 4 }}>
                  <Text variant="title">{formatTime(appt.starts_at, lang)}</Text>
                  <Text muted numberOfLines={1}>{appt.items.map((i) => (lang === 'en' && i.service_name_en_snapshot) || i.service_name_ar_snapshot).join('، ')}</Text>
                  <Row style={{ gap: theme.spacing.sm }}>
                    <Avatar name={appt.staff.display_name} uri={appt.staff.photo_url} size={24} />
                    <Text variant="caption" muted>{appt.staff.display_name}</Text>
                  </Row>
                </View>
                <StatusBadge status={appt.status} />
              </Row>
            </Card>
          </Section>
        ) : null}

        <Row style={{ gap: theme.spacing.md, alignItems: 'stretch' }}>
          {canBook ? (
            <PressableScale testID="book" accessibilityRole="button" onPress={() => router.push('/book')}
              style={{ flex: 1, backgroundColor: palette.brass, borderRadius: theme.radius.lg, padding: theme.spacing.lg, gap: theme.spacing.md, minHeight: 150 }}>
              <IconTile name="calendar-outline" tone="ink" />
              <Text variant="title" color={palette.ink}>{t('home.book')}</Text>
              <Text variant="caption" color={palette.graphite}>{t('home.bookHint')}</Text>
            </PressableScale>
          ) : null}
          {!entry ? (
            <PressableScale testID="join-queue" accessibilityRole="button" onPress={() => router.push('/queue/join')}
              style={{ flex: 1, backgroundColor: theme.colors.surface, borderWidth: 1, borderColor: theme.colors.border, borderRadius: theme.radius.lg, padding: theme.spacing.lg, gap: theme.spacing.md, minHeight: 150 }}>
              <IconTile name="people-outline" tone="oxblood" />
              <Text variant="title">{t('home.queue')}</Text>
              <Text variant="caption" muted>{t('home.queueHint')}</Text>
            </PressableScale>
          ) : null}
        </Row>
        {!canBook ? <Text muted>{t('book.disabled')}</Text> : null}

        {r?.program_active ? (
          <Card onPress={() => router.push('/(tabs)/loyalty')}>
            <Row style={{ gap: theme.spacing.md }}>
              <IconTile name="gift-outline" />
              <View style={{ flex: 1, gap: 6 }}>
                <Text bold>{t('home.points', { n: formatNumber(r.balance, lang) })}</Text>
                <View style={{ height: 8, borderRadius: 4, backgroundColor: theme.colors.surfaceAlt, overflow: 'hidden' }}>
                  <View style={{ width: `${Math.round(progress * 100)}%`, height: '100%', backgroundColor: palette.brass, borderRadius: 4 }} />
                </View>
                <Text variant="caption" muted>
                  {nextReward ? t('home.pointsLeft', { n: formatNumber(nextReward.points_cost - r.balance, lang), reward: rewardName }) : t('home.allRewards')}
                </Text>
              </View>
            </Row>
          </Card>
        ) : null}

        {staff.data?.length ? (
          <Section title={t('home.barbers')}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: theme.spacing.lg, paddingVertical: 4 }}>
              {staff.data.map((b) => (
                <PressableScale key={b.id} accessibilityRole="button" accessibilityLabel={t('home.withBarber', { name: b.display_name })}
                  onPress={() => router.push({ pathname: '/book', params: { staff: b.id } })} style={{ alignItems: 'center', gap: 6, width: 72 }}>
                  <Avatar name={b.display_name} uri={b.photo_url} size={64} />
                  <Text variant="caption" numberOfLines={1} style={{ textAlign: 'center' }}>{b.display_name}</Text>
                </PressableScale>
              ))}
            </ScrollView>
          </Section>
        ) : null}
      </View>
    </ScrollView>
  );
}
