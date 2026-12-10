import { useState } from 'react';
import { router } from 'expo-router';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { View } from 'react-native';
import { BarberPole, Button, Eyebrow, Input, Ornament, Screen, Text, errorMessage, toE164, useI18n, useTheme } from '@barber/mobile-core';
import { api } from '../lib/api';
import { useSession } from '../lib/session';

const schema = z.object({
  phone: z.string().refine((v) => !!toE164(v), 'login.invalidPhone'),
  password: z.string().min(1).max(128),
});
type Form = z.infer<typeof schema>;

export default function Login() {
  const { t } = useI18n();
  const theme = useTheme();
  const session = useSession();
  const [error, setError] = useState<string | null>(null);
  const { control, handleSubmit, formState } = useForm<Form>({ resolver: zodResolver(schema), defaultValues: { phone: '', password: '' } });

  const submit = handleSubmit(async (v) => {
    setError(null);
    try {
      const r = await api.auth.login({ phone: toE164(v.phone)!, password: v.password });
      await session.signedIn(r.user, r.salons);
      router.replace('/select');
    } catch (e) {
      setError(errorMessage(e, t));
    }
  });

  return (
    <Screen>
      <View style={{ alignItems: 'center', gap: 10, paddingTop: 24, paddingBottom: 8 }}>
        <BarberPole height={64} spinning={false} />
        <Eyebrow>{t('login.eyebrow')}</Eyebrow>
        <Text variant="display" style={{ textAlign: 'center' }}>{t('login.brand')}</Text>
        <Text muted style={{ textAlign: 'center' }}>{t('login.tagline')}</Text>
      </View>
      <Ornament />
      <Controller control={control} name="phone" render={({ field, fieldState }) => (
        <Input label={t('login.phone')} keyboardType="phone-pad" value={field.value} onChangeText={field.onChange} testID="phone"
          error={fieldState.error ? t('login.invalidPhone') : undefined} />
      )} />
      <Controller control={control} name="password" render={({ field }) => (
        <Input label={t('login.password')} secureTextEntry value={field.value} onChangeText={field.onChange} testID="password" />
      )} />
      {error ? <Text color={theme.colors.danger} testID="error">{error}</Text> : null}
      <Button title={t('login.submit')} onPress={submit} loading={formState.isSubmitting} testID="submit" />
      <Button title={t('pw.link')} variant="ghost" onPress={() => router.push('/forgot-password')} testID="forgot-link" />
      <Button title={t('reg.link')} variant="ghost" onPress={() => router.push('/register')} testID="register-link" />
    </Screen>
  );
}
