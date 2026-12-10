import { useState } from 'react';
import { router } from 'expo-router';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { BarberPole, Button, DemoCode, Input, Screen, Text, errorMessage, haptic, toE164, useI18n, useTheme } from '@barber/mobile-core';
import { api } from '../lib/api';
import { useSession } from '../lib/session';
import { Field, asciiDigits, v } from '../components/setup-ui';

const details = z.object({
  full_name: v.text('reg.invalidName'),
  password: z.string().min(8, 'reg.invalidPassword').max(128, 'reg.invalidPassword'),
  salon_name: v.text('reg.invalidName'),
  branch_name: v.text('reg.invalidName'),
  city: v.optText(100),
});
type Details = z.infer<typeof details>;

/** Salon self registration (decision #6): verify the owner's phone, then create the owner, salon, first branch and trial. */
export default function Register() {
  const { t, lang } = useI18n();
  const theme = useTheme();
  const session = useSession();
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [demoCode, setDemoCode] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const e164 = toE164(phone);

  const { control, handleSubmit, formState } = useForm<Details>({
    resolver: zodResolver(details),
    defaultValues: { full_name: '', password: '', salon_name: '', branch_name: t('reg.branchDefault'), city: '' },
  });

  const run = async (fn: () => Promise<void>) => {
    setError(null);
    setBusy(true);
    try { await fn(); } catch (e) { haptic.warning(); setError(errorMessage(e, t)); } finally { setBusy(false); }
  };
  const send = () => run(async () => {
    if (!e164) throw { message: t('login.invalidPhone') };
    const r = await api.auth.sendOtp({ phone: e164, purpose: 'register' });
    setDemoCode(r.demo_code ?? null);
    if (r.demo_code) setCode(r.demo_code);
    setStep(2);
  });
  const verify = () => run(async () => {
    const c = asciiDigits(code);
    if (!/^\d{6}$/.test(c)) throw { message: t('reg.invalidCode') };
    const r = await api.auth.verifyOtp({ phone: e164!, purpose: 'register', code: c });
    if (!('verification_token' in r)) throw { message: t('common.error') };
    setToken(r.verification_token);
    setStep(3);
  });
  const submit = handleSubmit((f) => run(async () => {
    await api.auth.register({
      full_name: f.full_name, phone: e164!, password: f.password, phone_verification_token: token!, preferred_language: lang,
      salon: { name: f.salon_name }, branch: { name: f.branch_name, city: f.city || undefined },
    });
    haptic.success();
    const me = await api.auth.me(); // memberships with role and permissions
    await session.signedIn(me.user, me.salons);
    router.replace('/');
  }));

  return (
    <Screen>
      <BarberPole height={48} spinning={busy} />
      <Text variant="headline">{t('reg.title')}</Text>
      <Text variant="caption" muted>{t('reg.step', { n: step })}</Text>
      {step === 1 ? (
        <>
          <Input label={t('login.phone')} keyboardType="phone-pad" value={phone} onChangeText={setPhone} testID="reg-phone" />
          <Text variant="caption" muted>{t('reg.phoneHint')}</Text>
          <Button title={t('reg.send')} onPress={send} loading={busy} disabled={!e164} testID="reg-send" />
        </>
      ) : null}
      {step === 2 ? (
        <>
          <Text bold>{e164}</Text>
          <DemoCode code={demoCode} label={t('demo.code')} />
          <Input label={t('reg.code')} keyboardType="number-pad" value={code} onChangeText={setCode} maxLength={6} autoFocus testID="reg-code" />
          <Button title={t('reg.verify')} onPress={verify} loading={busy} testID="reg-verify" />
          <Button title={t('reg.resend')} variant="ghost" onPress={send} disabled={busy} />
        </>
      ) : null}
      {step === 3 ? (
        <>
          <Field control={control} name="full_name" label={t('reg.owner')} testID="reg-name" />
          <Field control={control} name="salon_name" label={t('reg.salonName')} testID="reg-salon" />
          <Field control={control} name="branch_name" label={t('reg.branchName')} />
          <Field control={control} name="city" label={t('reg.city')} />
          <Field control={control} name="password" label={t('reg.password')} secure testID="reg-password" />
          <Text variant="caption" muted>{t('reg.trial')}</Text>
          <Button title={t('reg.submit')} onPress={submit} loading={busy || formState.isSubmitting} testID="reg-submit" />
        </>
      ) : null}
      {error ? <Text color={theme.colors.danger} testID="error">{error}</Text> : null}
      <Button title={t('reg.haveAccount')} variant="ghost" onPress={() => router.replace('/login')} />
    </Screen>
  );
}
