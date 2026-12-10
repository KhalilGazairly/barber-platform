import { router } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { PERMISSIONS } from '@barber/shared-types';
import { View } from 'react-native';
import { Button, Card, Chip, IconTile, type IconName, Row, Screen, Section, StatusBadge, Text, formatMoney, formatTime, useI18n } from '@barber/mobile-core';
import { api } from '../../lib/api';
import { useSession } from '../../lib/session';
import { useBranches } from '../../lib/use-catalog';
import { useMe } from '../../lib/use-me';

const SETUP_PERMS = [
  PERMISSIONS.SERVICES_MANAGE, PERMISSIONS.STAFF_MANAGE, PERMISSIONS.BRANCHES_MANAGE, PERMISSIONS.SETTINGS_UPDATE, PERMISSIONS.COMMISSIONS_MANAGE,
  PERMISSIONS.LOYALTY_MANAGE, PERMISSIONS.MEMBERSHIPS_MANAGE, PERMISSIONS.SALON_UPDATE, PERMISSIONS.MEMBERS_MANAGE,
];

export default function More() {
  const { t, lang, setLang } = useI18n();
  const s = useSession();
  const branches = useBranches();
  const me = useMe();
  const ownOnly = !s.can(PERMISSIONS.COMMISSIONS_READ) && s.can(PERMISSIONS.COMMISSIONS_READ_OWN);
  const recent = useQuery({
    queryKey: ['invoices', 'recent', s.branchId],
    queryFn: () => api.pos.list({ branch_id: s.branchId!, page: 1, page_size: 10 }),
    enabled: s.can(PERMISSIONS.POS_READ),
  });

  return (
    <Screen>
      <Section title={t('more.salon')}>
        <Text bold>{s.membership?.salon_name}</Text>
        <Text muted>{s.user?.full_name} · {s.membership?.role ? t(`role.${s.membership.role}`) : ''}</Text>
        {s.memberships.length > 1 ? <Button variant="ghost" title={t('login.pickSalon')} onPress={async () => { await s.selectSalon(''); router.replace('/select'); }} /> : null}
      </Section>
      {SETUP_PERMS.some((p) => s.can(p)) ? (
        <Card onPress={() => router.push('/setup')}>
          <Row style={{ gap: 12 }} >
            <IconTile name="construct-outline" tone="ink" />
            <View style={{ flex: 1 }}>
              <Text bold testID="setup-entry">{t('setup.entry')}</Text>
              <Text variant="caption" muted>{t('setup.entryHint')}</Text>
            </View>
          </Row>
        </Card>
      ) : null}
      {s.can(PERMISSIONS.CASH_CLOSE) || s.can(PERMISSIONS.REPORTS_READ) ? (
        <Entry icon="lock-closed-outline" title={t('cash.title')} hint={t('cash.entryHint')} testID="cash-entry" onPress={() => router.push('/cash')} />
      ) : null}
      {s.can(PERMISSIONS.EXPENSES_READ) || s.can(PERMISSIONS.EXPENSES_MANAGE) ? (
        <Entry icon="receipt-outline" title={t('exp.title')} hint={t('exp.entryHint')} testID="expenses-entry" onPress={() => router.push('/expenses')} />
      ) : null}
      {s.can(PERMISSIONS.REPORTS_READ) ? (
        <Entry icon="bar-chart-outline" title={t('rep.title')} hint={t('rep.entryHint')} testID="reports-entry" onPress={() => router.push('/reports')} />
      ) : null}
      {s.can(PERMISSIONS.COMMISSIONS_READ) ? (
        <Entry icon="cash-outline" title={t('po.title')} hint={t('po.entryHint')} testID="payouts-entry" onPress={() => router.push('/payouts')} />
      ) : null}
      {ownOnly ? (
        me.data?.my_staff_id
          ? <Entry icon="wallet-outline" title={t('earn.title')} hint={t('earn.entryHint')} testID="earnings-entry" onPress={() => router.push(`/payouts/${me.data!.my_staff_id}`)} />
          : me.data ? <Text variant="caption" muted>{t('earn.noStaff')}</Text> : null
      ) : null}
      {!s.membership?.branch_id && (branches.data?.length ?? 0) > 1 ? (
        <Section title={t('branch.title')}>
          <Row wrap>
            {branches.data!.filter((b) => b.is_active).map((b) => <Chip key={b.id} label={b.name} selected={b.id === s.branchId} onPress={() => s.selectBranch(b.id)} />)}
          </Row>
        </Section>
      ) : null}
      <Section title={t('more.language')}>
        <Row>
          <Chip label="العربية" selected={lang === 'ar'} onPress={() => setLang('ar')} />
          <Chip label="English" selected={lang === 'en'} onPress={() => setLang('en')} />
        </Row>
      </Section>
      {recent.data?.items.length ? (
        <Section title={t('more.recent')}>
          {recent.data.items.map((i) => (
            <Card key={i.id} onPress={() => router.push(`/invoice/${i.id}`)}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Text bold>{i.invoice_number ?? '—'} · {formatMoney(i.total, lang)}</Text>
                <StatusBadge status={i.status} />
              </Row>
              <Text muted>{i.customer?.full_name ?? t('inv.walkIn')} · {formatTime(i.created_at, lang)}</Text>
            </Card>
          ))}
        </Section>
      ) : null}
      <Button variant="danger" title={t('common.signOut')} onPress={async () => { await s.signOut(); router.replace('/login'); }} />
    </Screen>
  );
}

function Entry({ icon, title, hint, onPress, testID }: { icon: IconName; title: string; hint: string; onPress: () => void; testID: string }) {
  return (
    <Card onPress={onPress}>
      <Row style={{ gap: 12 }}>
        <IconTile name={icon} />
        <View style={{ flex: 1 }}>
          <Text bold testID={testID}>{title}</Text>
          <Text variant="caption" muted>{hint}</Text>
        </View>
      </Row>
    </Card>
  );
}
