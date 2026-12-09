import { useEffect, useState } from 'react';
import { Alert, Switch } from 'react-native';
import { router } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, Chip, Input, Loading, Row, Screen, Section, Text, errorMessage, useI18n } from '@barber/mobile-core';
import { api } from '../../lib/api';
import { useSession } from '../../lib/session';
import { registerForPush } from '../../lib/push';

export default function Profile() {
  const { t, lang, setLang } = useI18n();
  const session = useSession();
  const qc = useQueryClient();
  const me = useQuery({ queryKey: ['me'], queryFn: api.me.get });
  const [name, setName] = useState('');
  useEffect(() => { if (me.data) setName(me.data.full_name); }, [me.data]);

  const save = useMutation({
    mutationFn: (b: Parameters<typeof api.me.update>[0]) => api.me.update(b),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['me'] }); Alert.alert(t('profile.saved')); },
    onError: (e) => Alert.alert(errorMessage(e, t)),
  });
  const consents = useMutation({
    mutationFn: (b: Parameters<typeof api.me.consents>[0]) => api.me.consents(b),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['me'] }),
    onError: (e) => Alert.alert(errorMessage(e, t)),
  });
  const push = useMutation({ mutationFn: registerForPush });

  if (me.isLoading || !me.data) return <Loading />;
  const c = me.data.consents ?? {};

  return (
    <Screen>
      <Section title={t('profile.title')}>
        <Input label={t('login.name')} value={name} onChangeText={setName} />
        <Text muted>{me.data.phone_normalized}</Text>
        <Button title={t('common.save')} disabled={name.trim().length < 2 || name === me.data.full_name}
          loading={save.isPending} onPress={() => save.mutate({ full_name: name.trim() })} />
      </Section>

      <Section title={t('profile.language')}>
        <Row>
          <Chip label="العربية" selected={lang === 'ar'} onPress={() => { setLang('ar'); save.mutate({ preferred_language: 'ar' }); }} />
          <Chip label="English" selected={lang === 'en'} onPress={() => { setLang('en'); save.mutate({ preferred_language: 'en' }); }} />
        </Row>
      </Section>

      <Section title={t('profile.notifications')}>
        <Card>
          <Row style={{ justifyContent: 'space-between' }}>
            <Text>{t('profile.marketing')}</Text>
            <Switch value={!!c.marketing_push} onValueChange={(v) => consents.mutate({ marketing_push: v })} />
          </Row>
          <Row style={{ justifyContent: 'space-between' }}>
            <Text>{t('profile.marketingSms')}</Text>
            <Switch value={!!c.marketing_sms} onValueChange={(v) => consents.mutate({ marketing_sms: v })} />
          </Row>
        </Card>
        <Button variant="secondary" title={push.data ? t('profile.pushOn') : t('profile.push')} disabled={!!push.data}
          loading={push.isPending} onPress={() => push.mutate()} />
      </Section>

      <Button variant="ghost" title={t('login.changeSalon')} onPress={() => router.push('/salons')} />
      <Button variant="danger" title={t('common.signOut')} onPress={async () => { await session.signOut(); router.replace('/login'); }} />
    </Screen>
  );
}
