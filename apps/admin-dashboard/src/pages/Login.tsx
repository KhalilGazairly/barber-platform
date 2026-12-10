import { useState } from 'react';
import { Navigate, useNavigate } from 'react-router';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { api } from '../lib/api';
import { useI18n } from '../lib/i18n';
import { useAuth } from '../App';
import { errorText, Field, Scissors } from '../ui';

const schema = z.object({ phone: z.string().regex(/^\+?\d{10,15}$/), password: z.string().min(1) });
type Form = z.infer<typeof schema>;
/** Accepts 01xxxxxxxxx or +201xxxxxxxxx. */
const toE164 = (p: string) => (p.startsWith('+') ? p : p.startsWith('0') ? `+20${p.slice(1)}` : `+${p}`);

export function LoginPage() {
  const { t } = useI18n();
  const { user, setUser } = useAuth();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, formState } = useForm<Form>({ resolver: zodResolver(schema) });
  if (user) return <Navigate to="/" replace />;

  const submit = handleSubmit(async (v) => {
    setError(null);
    try {
      const r = await api.auth.login({ phone: toE164(v.phone.trim()), password: v.password });
      if (!r.user.is_platform_admin) {
        await api.auth.logout();
        setError(t('login.notAdmin'));
        return;
      }
      setUser(r.user);
      navigate('/');
    } catch (e) {
      setError(errorText(e, t('common.error')));
    }
  });

  return (
    <div className="login">
      <form className="card" onSubmit={submit} noValidate>
        <span className="eyebrow">{t('login.eyebrow')}</span>
        <h1>{t('login.title')}</h1>
        <div className="ornament"><Scissors size={16} /></div>
        <Field label={t('login.phone')} error={formState.errors.phone ? '✕' : undefined}>
          <input {...register('phone')} inputMode="tel" autoComplete="username" dir="ltr" />
        </Field>
        <Field label={t('login.password')}>
          <input {...register('password')} type="password" autoComplete="current-password" dir="ltr" />
        </Field>
        {error ? <div className="error" role="alert">{error}</div> : null}
        <button className="btn" type="submit" disabled={formState.isSubmitting}>{t('login.submit')}</button>
      </form>
    </div>
  );
}
