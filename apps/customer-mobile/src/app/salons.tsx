import { useState } from 'react';
import { router } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { Card, Empty, ErrorView, Input, Loading, Screen, Text, useI18n } from '@barber/mobile-core';
import { api } from '../lib/api';
import { useSession } from '../lib/session';

export default function Salons() {
  const { t } = useI18n();
  const session = useSession();
  const [search, setSearch] = useState('');
  const q = useQuery({ queryKey: ['salons', search], queryFn: () => api.discovery.salons({ search: search || undefined }) });

  return (
    <Screen>
      <Input label={t('salons.search')} value={search} onChangeText={setSearch} autoCorrect={false} />
      {q.isLoading ? <Loading /> : q.error ? <ErrorView error={q.error} onRetry={q.refetch} /> : !q.data?.length ? <Empty /> : q.data.map((s) => (
        <Card key={s.id} selected={s.id === session.salonId} onPress={async () => {
          await session.selectSalon(s.id, s.name);
          router.replace(session.signedIn && s.id === session.salonId ? '/(tabs)' : '/login');
        }}>
          <Text variant="title">{s.name}</Text>
          {s.city ? <Text muted>{s.city}</Text> : null}
          {s.description ? <Text muted numberOfLines={2}>{s.description}</Text> : null}
        </Card>
      ))}
    </Screen>
  );
}
