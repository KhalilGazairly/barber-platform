import { useState } from 'react';
import { Platform, Share, View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { LinkedAccount } from '@barber/api-client';
import { Button, Card, Input, Row, Section, Text, confirmAction, errorMessage, formatDate, haptic, toE164, useI18n, useTheme } from '@barber/mobile-core';
import { api } from '../lib/api';
import { useSession } from '../lib/session';
import { StatusBadgeText } from './setup-ui';

/** The barber's own sign-in: create it (a temporary password is shown once), see it, or remove it. */
export function StaffAccount({ staffId, staffPhone }: { staffId: string; staffPhone: string | null }) {
  const { t, lang } = useI18n();
  const theme = useTheme();
  const s = useSession();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['staff-account', staffId], queryFn: () => api.staff.account(staffId) });
  const [phone, setPhone] = useState(staffPhone ?? '');
  const [created, setCreated] = useState<LinkedAccount | null>(null);
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['staff-account', staffId] }); void qc.invalidateQueries({ queryKey: ['staff'] }); };

  const link = useMutation({
    mutationFn: () => api.staff.linkAccount(staffId, { phone: toE164(phone)! }),
    onSuccess: (r) => { haptic.success(); setCreated(r); refresh(); },
    onError: () => haptic.warning(),
  });
  const unlink = useMutation({ mutationFn: () => api.staff.unlinkAccount(staffId), onSuccess: () => { setCreated(null); refresh(); } });

  const share = async (r: LinkedAccount) => {
    const message = t('acct.shareMsg', { salon: s.membership?.salon_name ?? '', phone: r.phone, password: r.temporary_password ?? '' });
    if (Platform.OS === 'web') await navigator.clipboard?.writeText(message).catch(() => undefined);
    else await Share.share({ message });
  };

  const a = q.data;
  return (
    <Section title={t('acct.title')}>
      <Card>
        {created ? (
          created.temporary_password ? (
            <View style={{ gap: 6, padding: 12, borderRadius: 12, backgroundColor: theme.colors.surfaceAlt }}>
              <Text bold>{t('acct.tempTitle')}</Text>
              <Text variant="headline" testID="temp-password" style={{ letterSpacing: 1 }}>{created.temporary_password}</Text>
              <Text variant="caption" muted>{t('acct.tempBody')}</Text>
              <Button title={t('acct.share')} variant="secondary" onPress={() => share(created)} />
            </View>
          ) : <Text color={theme.colors.success}>{t('acct.existing')}</Text>
        ) : null}
        {q.isLoading ? null : a ? (
          <>
            <Row style={{ justifyContent: 'space-between' }}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text bold testID="account-linked">{t('acct.linked', { phone: a.phone ? `\u2066${a.phone}\u2069` : '' })}</Text>
                <Text variant="caption" muted>
                  {a.last_login_at ? t('acct.lastLogin', { d: formatDate(a.last_login_at, lang, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) }) : t('acct.never')}
                </Text>
              </View>
              {a.role ? <StatusBadgeText label={t(`role.${a.role}`)} tone={a.is_active ? 'success' : 'muted'} /> : null}
            </Row>
            {!a.is_active ? <Text variant="caption" color={theme.colors.danger}>{t('acct.disabled')}</Text> : null}
            {a.user_id !== s.user?.id ? (
              <Button title={t('acct.unlink')} variant="ghost" loading={unlink.isPending} onPress={async () => {
                if (await confirmAction(t('acct.unlink'), t('acct.unlinkConfirm'), { ok: t('common.confirm'), cancel: t('common.cancel') })) unlink.mutate();
              }} testID="account-unlink" />
            ) : null}
          </>
        ) : (
          <>
            <Text variant="caption" muted>{t('acct.none')}</Text>
            <Input label={t('acct.phone')} keyboardType="phone-pad" value={phone} onChangeText={setPhone} testID="account-phone" />
            <Button title={t('acct.create')} onPress={() => link.mutate()} disabled={!toE164(phone)} loading={link.isPending} testID="account-create" />
          </>
        )}
        {link.error ? <Text color={theme.colors.danger}>{errorMessage(link.error, t)}</Text> : null}
        {unlink.error ? <Text color={theme.colors.danger}>{errorMessage(unlink.error, t)}</Text> : null}
      </Card>
    </Section>
  );
}
