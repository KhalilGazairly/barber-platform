import { useState } from 'react';
import { router } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { Card, Chip, Empty, ErrorView, Loading, Row, Screen, StatusBadge, Text, formatDate, formatMoney, formatTime, useI18n } from '@barber/mobile-core';
import { api } from '../../lib/api';

export default function Bookings() {
  const { t, lang } = useI18n();
  const [scope, setScope] = useState<'upcoming' | 'past'>('upcoming');
  const q = useQuery({ queryKey: ['appointments', scope], queryFn: () => api.booking.list(scope) });
  return (
    <Screen>
      <Row>
        <Chip label={t('bookings.upcoming')} selected={scope === 'upcoming'} onPress={() => setScope('upcoming')} />
        <Chip label={t('bookings.past')} selected={scope === 'past'} onPress={() => setScope('past')} />
      </Row>
      {q.isLoading ? <Loading /> : q.error ? <ErrorView error={q.error} onRetry={q.refetch} /> : !q.data?.length ? <Empty /> : q.data.map((a) => (
        <Card key={a.id} onPress={() => router.push(`/appointment/${a.id}`)}>
          <Row style={{ justifyContent: 'space-between' }}>
            <Text bold>{formatDate(a.starts_at, lang)} · {formatTime(a.starts_at, lang)}</Text>
            <StatusBadge status={a.status} />
          </Row>
          <Text muted>{a.items.map((i) => (lang === 'en' && i.service_name_en_snapshot) || i.service_name_ar_snapshot).join('، ')}</Text>
          <Text muted>{t('appt.with', { name: a.staff.display_name })} · {formatMoney(a.subtotal, lang)}</Text>
        </Card>
      ))}
    </Screen>
  );
}
