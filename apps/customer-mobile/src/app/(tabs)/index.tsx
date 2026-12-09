import { router } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { Button, Card, Loading, Screen, Section, StatusBadge, Text, formatDate, formatTime, useI18n } from '@barber/mobile-core';
import { api } from '../../lib/api';
import { useSalonProfile } from '../../lib/use-salon';

export default function Home() {
  const { t, lang } = useI18n();
  const salon = useSalonProfile();
  const me = useQuery({ queryKey: ['me'], queryFn: api.me.get });
  const next = useQuery({ queryKey: ['appointments', 'upcoming'], queryFn: () => api.booking.list('upcoming') });
  const queue = useQuery({ queryKey: ['queue', 'active'], queryFn: api.queue.active, refetchInterval: 30_000 });

  if (salon.isLoading || me.isLoading) return <Loading />;
  const appt = next.data?.[0];
  const entry = queue.data?.[0];
  const rating = salon.data?.rating;

  return (
    <Screen>
      <Text variant="headline">{t('home.greeting', { name: me.data?.full_name.split(' ')[0] ?? '' })}</Text>
      {rating?.count ? <Text muted>{t('home.rating', { avg: rating.average?.toFixed(1) ?? '-', count: rating.count })}</Text> : null}

      {entry ? (
        <Card onPress={() => router.push(`/queue/${entry.id}`)}>
          <Text variant="title">{t('home.inQueue')}</Text>
          <Text>{t('queue.ticket', { n: entry.ticket_number })} · {t('queue.ahead', { n: entry.people_ahead })}</Text>
          <StatusBadge status={entry.status} />
        </Card>
      ) : null}

      {appt ? (
        <Section title={t('home.next')}>
          <Card onPress={() => router.push(`/appointment/${appt.id}`)}>
            <Text variant="title">{formatDate(appt.starts_at, lang)} · {formatTime(appt.starts_at, lang)}</Text>
            <Text muted>{t('appt.with', { name: appt.staff.display_name })}</Text>
            <StatusBadge status={appt.status} />
          </Card>
        </Section>
      ) : null}

      {salon.data?.allow_online_booking !== false
        ? <Button title={t('home.book')} onPress={() => router.push('/book')} testID="book" />
        : <Text muted>{t('book.disabled')}</Text>}
      {!entry ? <Button variant="secondary" title={t('home.queue')} onPress={() => router.push('/queue/join')} /> : null}
    </Screen>
  );
}
