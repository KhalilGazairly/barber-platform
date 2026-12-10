import { useState } from 'react';
import { router } from 'expo-router';
import { useMutation } from '@tanstack/react-query';
import { ApiError } from '@barber/api-client';
import { View } from 'react-native';
import { BarberPole, Button, DemoCode, Input, Screen, Text, errorMessage, haptic, toE164, useI18n, useTheme } from '@barber/mobile-core';
import { api } from '../lib/api';
import { useSession } from '../lib/session';
import { registerForPush } from '../lib/push';

/**
 * Phone + OTP sign-in. A new customer gets NAME_REQUIRED for a correct code; the code stays
 * valid, so we ask for the name and verify the same code again.
 */
export default function Login() {
  const { t } = useI18n();
  const theme = useTheme();
  const session = useSession();
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [demoCode, setDemoCode] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [step, setStep] = useState<'phone' | 'code'>('phone');
  const [needName, setNeedName] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const e164 = toE164(phone);

  const send = useMutation({
    mutationFn: () => api.auth.sendOtp(e164!),
    onSuccess: (r) => { setStep('code'); setDemoCode(r.demo_code ?? null); setCode(r.demo_code ?? ''); setNeedName(false); setError(null); },
    onError: (e) => setError(errorMessage(e, t)),
  });
  const verify = useMutation({
    mutationFn: () => api.auth.verifyOtp(e164!, code, needName ? name.trim() : undefined),
    onSuccess: () => {
      haptic.success();
      session.markSignedIn();
      void registerForPush().catch(() => undefined);
      router.replace('/(tabs)');
    },
    onError: (e) => {
      if (e instanceof ApiError && e.code === 'NAME_REQUIRED') {
        setNeedName(true); setError(null);
      } else setError(errorMessage(e, t));
    },
  });

  return (
    <Screen>
      <View style={{ alignItems: 'center', gap: theme.spacing.sm, paddingVertical: theme.spacing.lg }}>
        <BarberPole height={72} spinning={send.isPending || verify.isPending} />
        <Text variant="headline" style={{ textAlign: 'center' }}>{session.salonName}</Text>
        <Text muted style={{ textAlign: 'center' }}>{t('login.tagline')}</Text>
      </View>
      {step === 'phone' ? (
        <>
          <Input label={t('login.phone')} value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="01xxxxxxxxx"
            error={phone.length >= 11 && !e164 ? t('login.invalidPhone') : undefined} testID="phone" />
          {error ? <Text color={theme.colors.danger}>{error}</Text> : null}
          <Button title={t('login.sendCode')} onPress={() => send.mutate()} loading={send.isPending} disabled={!e164} testID="send" />
        </>
      ) : (
        <>
          <Text muted>{t('login.codeSent', { phone })}</Text>
          <DemoCode code={demoCode} label={t('demo.code')} />
          <Input label={t('login.code')} value={code} onChangeText={setCode} keyboardType="number-pad" maxLength={6} textContentType="oneTimeCode" testID="code" />
          {needName ? (
            <>
              <Text>{t('login.nameNeeded')}</Text>
              <Input label={t('login.name')} value={name} onChangeText={setName} autoFocus testID="name" />
            </>
          ) : null}
          {error ? <Text color={theme.colors.danger}>{error}</Text> : null}
          <Button title={t('login.verify')} onPress={() => verify.mutate()} loading={verify.isPending}
            disabled={code.length !== 6 || (needName && name.trim().length < 2)} testID="verify" />
          <Button variant="ghost" title={t('login.phone')} onPress={() => { setStep('phone'); setNeedName(false); setError(null); }} />
        </>
      )}
      <Button variant="ghost" title={t('login.changeSalon')} onPress={() => router.push('/salons')} />
    </Screen>
  );
}
