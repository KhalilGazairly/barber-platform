import { useState } from 'react';
import { Alert, FlatList, Modal, View } from 'react-native';
import { router } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PERMISSIONS } from '@barber/shared-types';
import { Button, Card, Empty, ErrorView, Input, Loading, Screen, Text, errorMessage, toE164, useI18n, useTheme } from '@barber/mobile-core';
import { api } from '../../lib/api';
import { useSession } from '../../lib/session';

export default function Customers() {
  const { t } = useI18n();
  const theme = useTheme();
  const s = useSession();
  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState(false);
  const q = useQuery({ queryKey: ['customers', search], queryFn: () => api.customers.list({ search: search.trim() || undefined, page_size: 50 }) });

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.background, padding: 12, gap: 10 }}>
      <Input label={t('cust.search')} value={search} onChangeText={setSearch} autoCorrect={false} />
      {s.can(PERMISSIONS.CUSTOMERS_MANAGE) ? <Button variant="secondary" title={t('cust.new')} onPress={() => setCreating(true)} /> : null}
      {q.isLoading ? <Loading /> : q.error ? <ErrorView error={q.error} onRetry={q.refetch} /> : (
        <FlatList
          data={q.data?.items ?? []}
          keyExtractor={(c) => c.id}
          contentContainerStyle={{ gap: 8 }}
          ListEmptyComponent={<Empty />}
          renderItem={({ item: c }) => (
            <Card onPress={() => router.push(`/customer/${c.id}`)}>
              <Text bold>{c.full_name}</Text>
              <Text muted>{c.phone_normalized}</Text>
            </Card>
          )}
        />
      )}
      <Modal visible={creating} animationType="slide" onRequestClose={() => setCreating(false)}>
        <NewCustomer onDone={(id) => { setCreating(false); if (id) router.push(`/customer/${id}`); }} />
      </Modal>
    </View>
  );
}

function NewCustomer({ onDone }: { onDone: (id?: string) => void }) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const create = useMutation({
    mutationFn: () => api.customers.create({ full_name: name.trim(), phone: toE164(phone)! }),
    onSuccess: (c) => { void qc.invalidateQueries({ queryKey: ['customers'] }); onDone(c.id); },
    onError: (e) => Alert.alert(errorMessage(e, t)),
  });
  return (
    <Screen>
      <Input label={t('cust.name')} value={name} onChangeText={setName} />
      <Input label={t('cust.phone')} value={phone} onChangeText={setPhone} keyboardType="phone-pad"
        error={phone.length >= 11 && !toE164(phone) ? t('login.invalidPhone') : undefined} />
      <Button title={t('common.save')} disabled={name.trim().length < 2 || !toE164(phone)} loading={create.isPending} onPress={() => create.mutate()} />
      <Button variant="ghost" title={t('common.back')} onPress={() => onDone()} />
    </Screen>
  );
}
