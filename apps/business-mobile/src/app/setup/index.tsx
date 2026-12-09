import { router, type Href } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { PERMISSIONS } from '@barber/shared-types';
import { Card, IconName, IconTile, Row, Screen, Section, Text, useI18n, useTheme } from '@barber/mobile-core';
import { api } from '../../lib/api';
import { useSession } from '../../lib/session';

type Item = { href: Href; icon: IconName; title: string; hint: string; perm: string[]; testID: string };

/** Everything a salon needs to configure, in the order a new salon needs it. */
export default function SetupHub() {
  const { t } = useI18n();
  const theme = useTheme();
  const s = useSession();
  const salonId = s.membership?.salon_id;
  const services = useQuery({ queryKey: ['services', salonId, 'all'], queryFn: api.services.all, enabled: s.can(PERMISSIONS.SERVICES_READ) });
  const staff = useQuery({ queryKey: ['staff', salonId, 'all'], queryFn: () => api.staff.list(), enabled: s.can(PERMISSIONS.STAFF_READ) });
  const branch = useQuery({ queryKey: ['branch', s.branchId], queryFn: () => api.branches.get(s.branchId!), enabled: !!s.branchId });

  const items: Item[] = [
    { href: '/setup/services', icon: 'cut-outline', title: t('setup.services'), hint: t('setup.servicesHint'), perm: [PERMISSIONS.SERVICES_MANAGE], testID: 'setup-services' },
    { href: '/setup/barbers', icon: 'people-outline', title: t('setup.barbers'), hint: t('setup.barbersHint'), perm: [PERMISSIONS.STAFF_MANAGE], testID: 'setup-barbers' },
    { href: '/setup/hours', icon: 'time-outline', title: t('setup.hours'), hint: t('setup.hoursHint'), perm: [PERMISSIONS.BRANCHES_MANAGE], testID: 'setup-hours' },
    { href: '/setup/booking', icon: 'options-outline', title: t('setup.booking'), hint: t('setup.bookingHint'), perm: [PERMISSIONS.SETTINGS_UPDATE], testID: 'setup-booking' },
    { href: '/setup/commissions', icon: 'pie-chart-outline', title: t('setup.commissions'), hint: t('setup.commissionsHint'), perm: [PERMISSIONS.COMMISSIONS_MANAGE], testID: 'setup-commissions' },
    { href: '/setup/loyalty', icon: 'gift-outline', title: t('setup.loyalty'), hint: t('setup.loyaltyHint'), perm: [PERMISSIONS.LOYALTY_MANAGE], testID: 'setup-loyalty' },
    { href: '/setup/memberships', icon: 'card-outline', title: t('setup.memberships'), hint: t('setup.membershipsHint'), perm: [PERMISSIONS.MEMBERSHIPS_MANAGE], testID: 'setup-memberships' },
    { href: '/setup/team', icon: 'key-outline', title: t('team.title'), hint: t('team.entryHint'), perm: [PERMISSIONS.MEMBERS_MANAGE], testID: 'setup-team' },
    { href: '/photos', icon: 'images-outline', title: t('setup.photos'), hint: t('photos.entryHint'), perm: [PERMISSIONS.SALON_UPDATE, PERMISSIONS.STAFF_MANAGE], testID: 'setup-photos' },
  ];
  const visible = items.filter((i) => i.perm.some((p) => s.can(p)));

  const steps = [
    { done: (services.data?.filter((x) => x.is_active).length ?? 0) > 0, label: t('setup.step.services'), ready: services.isSuccess },
    { done: (staff.data?.filter((x) => x.status === 'active').length ?? 0) > 0, label: t('setup.step.barbers'), ready: staff.isSuccess },
    { done: (branch.data?.working_hours.length ?? 0) > 0, label: t('setup.step.hours'), ready: branch.isSuccess },
  ].filter((x) => x.ready);
  const pending = steps.some((x) => !x.done);

  return (
    <Screen>
      {pending ? (
        <Section title={t('setup.checklist')}>
          <Card>
            {steps.map((x) => (
              <Row key={x.label} style={{ gap: 10 }}>
                <Ionicons name={x.done ? 'checkmark-circle' : 'ellipse-outline'} size={22} color={x.done ? theme.colors.success : theme.colors.textMuted} />
                <Text muted={x.done} style={x.done ? { textDecorationLine: 'line-through' } : undefined}>{x.label}</Text>
              </Row>
            ))}
          </Card>
        </Section>
      ) : null}
      {visible.map((i) => (
        <Card key={i.testID} onPress={() => router.push(i.href)}>
          <Row style={{ gap: 12 }}>
            <IconTile name={i.icon} />
            <View style={{ flex: 1 }}>
              <Text bold testID={i.testID}>{i.title}</Text>
              <Text variant="caption" muted>{i.hint}</Text>
            </View>
          </Row>
        </Card>
      ))}
    </Screen>
  );
}
