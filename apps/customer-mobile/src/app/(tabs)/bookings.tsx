import { useState } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { Avatar, Button, Card, Chip, EmptyState, ErrorView, Loading, Row, Screen, StatusBadge, Text, formatMoney, formatTime, useI18n, useTheme } from '@barber/mobile-core';
import { api } from '../../lib/api';
import { DateTile } from '../../components/visit';

export default function Bookings() {
  const { t, lang } = useI18n();
  const theme = useTheme();
  const [scope, setScope] = useState<'upcoming' | 'past'>('upcoming');
  const q = useQuery({ queryKey: ['appointments', scope], queryFn: () => api.booking.list(scope) });
  return (
    <Screen>
      <Row>
        <Chip label={t('bookings.upcoming')} selected={scope === 'upcoming'} onPress={() => setScope('upcoming')} />
        <Chip label={t('bookings.past')} selected={scope === 'past'} onPress={() => setScope('past')} />
      </Row>
      {q.isLoading ? <Loading /> : q.error ? <ErrorView error={q.error} onRetry={q.refetch} /> : !q.data?.length ? (
        <EmptyState icon="calendar-outline" title={t(scope === 'upcoming' ? 'bookings.emptyUpcoming' : 'bookings.emptyPast')} body={t('bookings.emptyHint')}
          action={<Button title={t('home.book')} onPress={() => router.push('/book')} />} />
      ) : q.data.map((a) => (
        <Card key={a.id} onPress={() => router.push(`/appointment/${a.id}`)}>
          <Row style={{ gap: theme.spacing.md, alignItems: 'flex-start' }}>
            <DateTile iso={a.starts_at} size={56} />
            <View style={{ flex: 1, gap: 2 }}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Text bold>{formatTime(a.starts_at, lang)}</Text>
                <StatusBadge status={a.status} />
              </Row>
              <Text muted numberOfLines={1}>{a.items.map((i) => (lang === 'en' && i.service_name_en_snapshot) || i.service_name_ar_snapshot).join('، ')}</Text>
              <Row style={{ gap: 6 }}>
                <Avatar name={a.staff.display_name} uri={a.staff.photo_url} size={22} />
                <Text variant="caption" muted>{a.staff.display_name}</Text>
                <Text variant="caption" bold style={{ marginStart: 'auto' }}>{formatMoney(a.subtotal, lang)}</Text>
              </Row>
            </View>
          </Row>
        </Card>
      ))}
    </Screen>
  );
}
