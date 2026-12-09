import { useState } from 'react';
import { router } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Card, EmptyState, ErrorView, Input, Loading, Row, SalonMark, Screen, Text, useI18n, useTheme } from '@barber/mobile-core';
import { api } from '../lib/api';
import { useSession } from '../lib/session';

export default function Salons() {
  const { t } = useI18n();
  const theme = useTheme();
  const session = useSession();
  const [search, setSearch] = useState('');
  const q = useQuery({ queryKey: ['salons', search], queryFn: () => api.discovery.salons({ search: search || undefined }) });

  return (
    <Screen>
      <Input label={t('salons.search')} value={search} onChangeText={setSearch} autoCorrect={false} />
      {q.isLoading ? <Loading /> : q.error ? <ErrorView error={q.error} onRetry={q.refetch} /> : !q.data?.length ? <EmptyState icon="search-outline" title={t('common.empty')} /> : q.data.map((s) => (
        <Card key={s.id} selected={s.id === session.salonId} onPress={async () => {
          await session.selectSalon(s.id, s.name);
          router.replace(session.signedIn && s.id === session.salonId ? '/(tabs)' : '/login');
        }}>
          <Row style={{ gap: theme.spacing.md }}>
            <SalonMark name={s.name} uri={s.logo_url} size={56} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text variant="title" numberOfLines={1}>{s.name}</Text>
              {s.city ? (
                <Row style={{ gap: 4 }}>
                  <Ionicons name="location-outline" size={14} color={theme.colors.textMuted} />
                  <Text variant="caption" muted>{s.city}</Text>
                </Row>
              ) : null}
            </View>
          </Row>
          {s.description ? <Text muted numberOfLines={2}>{s.description}</Text> : null}
        </Card>
      ))}
    </Screen>
  );
}
