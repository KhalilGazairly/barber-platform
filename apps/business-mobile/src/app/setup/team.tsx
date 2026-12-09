import { useState } from 'react';
import { View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Member } from '@barber/api-client';
import {
  Avatar, Button, Card, Choice, ErrorView, Input, Loading, Row, Screen, Section, SwitchRow, Text, errorMessage, haptic, toE164, useI18n, useTheme,
} from '@barber/mobile-core';
import { api } from '../../lib/api';
import { useSession } from '../../lib/session';
import { useBranches } from '../../lib/use-catalog';
import { StatusBadgeText } from '../../components/setup-ui';

type StaffRole = 'MANAGER' | 'RECEPTIONIST' | 'BARBER';
const ROLES: StaffRole[] = ['MANAGER', 'RECEPTIONIST', 'BARBER'];

/** Salon members and their role / branch. Barber sign-ins are created from the barber screen so they link to the barber. */
export default function Team() {
  const { t } = useI18n();
  const s = useSession();
  const q = useQuery({ queryKey: ['members', s.membership?.salon_id], queryFn: api.salon.members });
  const [open, setOpen] = useState<string | null>(null);
  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorView error={q.error} onRetry={q.refetch} />;
  const order = { OWNER: 0, MANAGER: 1, RECEPTIONIST: 2, BARBER: 3 } as const;
  const rows = [...(q.data ?? [])].sort((a, b) => Number(b.is_active) - Number(a.is_active) || order[a.role] - order[b.role]);
  return (
    <Screen>
      <Text variant="caption" muted>{t('team.hint')}</Text>
      <Invite />
      <Section title={t('team.title')}>
        {rows.map((m) => <MemberCard key={m.id} m={m} open={open === m.id} onToggle={() => setOpen(open === m.id ? null : m.id)} />)}
      </Section>
    </Screen>
  );
}

function MemberCard({ m, open, onToggle }: { m: Member; open: boolean; onToggle: () => void }) {
  const { t } = useI18n();
  const theme = useTheme();
  const s = useSession();
  const qc = useQueryClient();
  const branches = useBranches();
  const editable = m.role !== 'OWNER' && m.user_id !== s.user?.id;
  const multi = (branches.data?.filter((b) => b.is_active).length ?? 0) > 1;
  const update = useMutation({
    mutationFn: (b: { role?: StaffRole; is_active?: boolean; branch_id?: string | null }) => api.salon.updateMember(m.id, b),
    onSuccess: () => { haptic.success(); void qc.invalidateQueries({ queryKey: ['members'] }); },
  });
  const branchName = m.branch_id ? branches.data?.find((b) => b.id === m.branch_id)?.name : multi ? t('team.allBranches') : null;
  return (
    <Card onPress={editable ? onToggle : undefined}>
      <Row style={{ gap: 12 }}>
        <Avatar name={m.full_name} size={40} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text bold muted={!m.is_active}>{m.full_name}{m.user_id === s.user?.id ? ` · ${t('team.you')}` : ''}</Text>
          <Text variant="caption" muted>{`\u2066${m.phone}\u2069`}{branchName ? ` · ${branchName}` : ''}</Text>
        </View>
        <View style={{ alignItems: 'flex-end', gap: 4 }}>
          <StatusBadgeText label={t(`role.${m.role}`)} tone={m.is_active ? 'success' : 'muted'} />
          {!m.is_active ? <StatusBadgeText label={t('setup.inactive')} /> : null}
        </View>
      </Row>
      {open && editable ? (
        <View style={{ gap: 8 }}>
          <Text variant="caption" muted>{t('team.role')}</Text>
          <Choice options={ROLES.map((r) => ({ value: r, label: t(`role.${r}`) }))} value={m.role as StaffRole} onChange={(role) => update.mutate({ role })} />
          {multi ? (
            <>
              <Text variant="caption" muted>{t('team.branch')}</Text>
              <Choice
                options={[{ value: '', label: t('team.allBranches') }, ...branches.data!.filter((b) => b.is_active).map((b) => ({ value: b.id, label: b.name }))]}
                value={m.branch_id ?? ''} onChange={(v) => update.mutate({ branch_id: v || null })}
              />
            </>
          ) : null}
          <SwitchRow label={t('team.active')} value={m.is_active} onValueChange={(is_active) => update.mutate({ is_active })} />
          {update.error ? <Text color={theme.colors.danger}>{errorMessage(update.error, t)}</Text> : null}
        </View>
      ) : null}
    </Card>
  );
}

function Invite() {
  const { t } = useI18n();
  const theme = useTheme();
  const s = useSession();
  const qc = useQueryClient();
  const branches = useBranches();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [role, setRole] = useState<'MANAGER' | 'RECEPTIONIST'>('RECEPTIONIST');
  const [branch, setBranch] = useState<string>(s.branchId ?? '');
  const [temp, setTemp] = useState<{ phone: string; password?: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const multi = (branches.data?.filter((b) => b.is_active).length ?? 0) > 1;
  const m = useMutation({
    mutationFn: () => api.salon.invite({ full_name: name.trim(), phone: toE164(phone)!, role, branch_id: multi ? branch || undefined : undefined }),
    onSuccess: (r) => {
      haptic.success();
      setTemp({ phone: toE164(phone)!, password: r.temporary_password });
      setOpen(false); setName(''); setPhone('');
      void qc.invalidateQueries({ queryKey: ['members'] });
    },
    onError: (e) => setError(errorMessage(e, t)),
  });
  const submit = () => {
    setError(null);
    if (!name.trim() || !toE164(phone)) return setError(t('team.invalid'));
    m.mutate();
  };
  return (
    <>
      {temp ? (
        <Card>
          <Text bold color={theme.colors.success}>{t('team.added')} ✓</Text>
          {temp.password ? (
            <>
              <Text>{t('acct.tempTitle')}: <Text bold testID="member-temp-password">{temp.password}</Text></Text>
              <Text variant="caption" muted>{t('acct.tempBody')}</Text>
            </>
          ) : <Text variant="caption" muted>{t('acct.existing')}</Text>}
        </Card>
      ) : null}
      {!open ? <Button title={t('team.add')} onPress={() => { setTemp(null); setOpen(true); }} testID="member-new" /> : (
        <Card>
          <Input label={t('team.name')} value={name} onChangeText={setName} testID="member-name" />
          <Input label={t('team.phone')} value={phone} onChangeText={setPhone} keyboardType="phone-pad" testID="member-phone" />
          <Text variant="caption" muted>{t('team.role')}</Text>
          <Choice options={(['RECEPTIONIST', 'MANAGER'] as const).map((r) => ({ value: r, label: t(`role.${r}`) }))} value={role} onChange={setRole} />
          {multi ? (
            <>
              <Text variant="caption" muted>{t('team.branch')}</Text>
              <Choice options={[{ value: '', label: t('team.allBranches') }, ...branches.data!.filter((b) => b.is_active).map((b) => ({ value: b.id, label: b.name }))]} value={branch} onChange={setBranch} />
            </>
          ) : null}
          {error ? <Text color={theme.colors.danger}>{error}</Text> : null}
          <Row>
            <View style={{ flex: 1 }}><Button title={t('common.cancel')} variant="ghost" onPress={() => setOpen(false)} /></View>
            <View style={{ flex: 2 }}><Button title={t('common.save')} onPress={submit} loading={m.isPending} testID="member-save" /></View>
          </Row>
        </Card>
      )}
    </>
  );
}
