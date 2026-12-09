import { router } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { View } from 'react-native';
import { Avatar, Button, Card, EmptyState, ErrorView, Loading, Row, Screen, Section, Text, useI18n } from '@barber/mobile-core';
import { StatusBadgeText } from '../../components/setup-ui';
import { api } from '../../lib/api';
import { useSession } from '../../lib/session';
import { useBranches } from '../../lib/use-catalog';

/** Barbers of the salon (or of the member's branch), grouped by branch. */
export default function Barbers() {
  const { t } = useI18n();
  const s = useSession();
  const branches = useBranches();
  const q = useQuery({ queryKey: ['staff', s.membership?.salon_id, 'all'], queryFn: () => api.staff.list() });
  const add = <Button title={t('barber.new')} onPress={() => router.push('/setup/barber/new')} testID="barber-new" />;

  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorView error={q.error} onRetry={q.refetch} />;
  const rows = q.data ?? [];
  if (!rows.length) return <Screen><EmptyState icon="people-outline" title={t('barber.empty')} body={t('barber.emptyBody')} action={add} /></Screen>;
  const multi = (branches.data?.length ?? 0) > 1;
  const groups = multi ? (branches.data ?? []).map((b) => ({ key: b.id, title: b.name, items: rows.filter((r) => r.branch_id === b.id) })) : [{ key: 'all', title: '', items: rows }];

  return (
    <Screen>
      {add}
      {groups.filter((g) => g.items.length).map((g) => {
        const list = g.items.map((x) => (
          <Card key={x.id} onPress={() => router.push(`/setup/barber/${x.id}`)}>
            <Row style={{ gap: 12 }}>
              <Avatar name={x.display_name} uri={x.photo_url} size={44} />
              <View style={{ flex: 1 }}>
                <Text bold muted={x.status !== 'active'}>{x.display_name}</Text>
                {x.status !== 'active' ? <StatusBadgeText label={t(`barber.status.${x.status}`)} /> : null}
              </View>
            </Row>
          </Card>
        ));
        return g.title ? <Section key={g.key} title={g.title}>{list}</Section> : <View key={g.key} style={{ gap: 12 }}>{list}</View>;
      })}
    </Screen>
  );
}
