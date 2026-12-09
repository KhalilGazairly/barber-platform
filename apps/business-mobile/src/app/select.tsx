import { useEffect } from 'react';
import { Redirect, router } from 'expo-router';
import { Card, Empty, Loading, Screen, Section, Text, useI18n } from '@barber/mobile-core';
import { useSession } from '../lib/session';
import { useBranches } from '../lib/use-catalog';

/** Salon picker (users may work for several salons), then branch picker when the role isn't tied to one branch. */
export default function Select() {
  const { t } = useI18n();
  const s = useSession();
  const branches = useBranches();
  const active = (branches.data ?? []).filter((b) => b.is_active);
  const only = !s.branchId && active.length === 1 ? active[0].id : null;
  // A single active branch needs no choice.
  useEffect(() => { if (only) void s.selectBranch(only); }, [only]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!s.ready) return <Loading />;
  if (!s.memberships.length) return <Screen><Empty text={t('login.noSalon')} /></Screen>;

  if (!s.membership) {
    return (
      <Screen>
        {s.memberships.map((m) => (
          <Card key={m.salon_id} onPress={() => s.selectSalon(m.salon_id)}>
            <Text variant="title">{m.salon_name}</Text>
            <Text muted>{m.role}</Text>
          </Card>
        ))}
      </Screen>
    );
  }

  if (s.branchId) {
    // The role is fixed to a branch, or one was picked already.
    return <Redirect href="/(tabs)" />;
  }
  if (branches.isLoading || only) return <Loading />;
  return (
    <Screen>
      <Section title={t('branch.pick')}>
        {active.map((b) => (
          <Card key={b.id} onPress={async () => { await s.selectBranch(b.id); router.replace('/(tabs)'); }}>
            <Text variant="title">{b.name}</Text>
            {b.city ? <Text muted>{b.city}</Text> : null}
          </Card>
        ))}
      </Section>
    </Screen>
  );
}
