import { useState } from 'react';
import { router } from 'expo-router';
import { Button, DemoCode, Input, Screen, Text, errorMessage, haptic, toE164, useI18n, useTheme } from '@barber/mobile-core';
import { api } from '../lib/api';
import { useSession } from '../lib/session';
import { asciiDigits } from '../components/setup-ui';

/** Sets a password with a phone code: for a forgotten password, and for staff whose account the owner created. */
export default function ForgotPassword() {
  const { t } = useI18n();
  const theme = useTheme();
  const session = useSession();
  const [step, setStep] = useState<1 | 2>(1);
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [demoCode, setDemoCode] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const e164 = toE164(phone);

  const run = async (fn: () => Promise<void>) => {
    setError(null);
    setBusy(true);
    try { await fn(); } catch (e) { haptic.warning(); setError(errorMessage(e, t)); } finally { setBusy(false); }
  };
  const send = () => run(async () => {
    const r = await api.auth.sendOtp({ phone: e164!, purpose: 'reset_password' });
    setDemoCode(r.demo_code ?? null);
    if (r.demo_code) setCode(r.demo_code);
    setStep(2);
  });
  const save = () => run(async () => {
    const c = asciiDigits(code);
    if (!/^\d{6}$/.test(c)) throw { message: t('reg.invalidCode') };
    if (password.length < 8) throw { message: t('reg.invalidPassword') };
    const v = await api.auth.verifyOtp({ phone: e164!, purpose: 'reset_password', code: c });
    if (!('verification_token' in v)) throw { message: t('common.error') };
    await api.auth.resetPassword({ phone: e164!, phone_verification_token: v.verification_token, new_password: password });
    const r = await api.auth.login({ phone: e164!, password });
    haptic.success();
    await session.signedIn(r.user, r.salons);
    router.replace('/select');
  });

  return (
    <Screen>
      <Text variant="headline">{t('pw.title')}</Text>
      {step === 1 ? (
        <>
          <Input label={t('login.phone')} keyboardType="phone-pad" value={phone} onChangeText={setPhone} testID="pw-phone" />
          <Text variant="caption" muted>{t('pw.hint')}</Text>
          <Button title={t('reg.send')} onPress={send} loading={busy} disabled={!e164} testID="pw-send" />
        </>
      ) : (
        <>
          <Text bold>{e164}</Text>
          <DemoCode code={demoCode} label={t('demo.code')} />
          <Input label={t('reg.code')} keyboardType="number-pad" value={code} onChangeText={setCode} maxLength={6} testID="pw-code" />
          <Input label={t('pw.new')} secureTextEntry autoCapitalize="none" value={password} onChangeText={setPassword} testID="pw-new" />
          <Button title={t('pw.submit')} onPress={save} loading={busy} testID="pw-save" />
          <Button title={t('reg.resend')} variant="ghost" onPress={send} disabled={busy} />
        </>
      )}
      {error ? <Text color={theme.colors.danger} testID="error">{error}</Text> : null}
    </Screen>
  );
}
