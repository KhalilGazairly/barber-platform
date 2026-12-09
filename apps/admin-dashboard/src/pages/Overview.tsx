import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { fmt, useI18n } from '../lib/i18n';
import { ErrorBox, Loading } from '../ui';

export function OverviewPage() {
  const { t, lang } = useI18n();
  const q = useQuery({ queryKey: ['platform', 'overview'], queryFn: api.platform.overview });
  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorBox error={q.error} onRetry={() => void q.refetch()} />;
  const d = q.data;
  const total = (r: Record<string, number>) => Object.values(r).reduce((a, b) => a + b, 0);
  const breakdown = (r: Record<string, number>) => Object.entries(r).map(([k, v]) => `${t(`status.${k}`)}: ${fmt.num(v, lang)}`).join(' · ');
  return (
    <>
      <h1>{t('nav.overview')}</h1>
      <div className="stats">
        <div className="card stat"><span>{t('ov.salons')}</span><strong>{fmt.num(total(d.salons), lang)}</strong><small>{breakdown(d.salons)}</small></div>
        <div className="card stat"><span>{t('ov.subscriptions')}</span><strong>{fmt.num(total(d.subscriptions), lang)}</strong><small>{breakdown(d.subscriptions)}</small></div>
        <div className="card stat"><span>{t('ov.revenue')}</span><strong>{fmt.money(d.platform_revenue_30d, lang)}</strong></div>
        <div className="card stat"><span>{t('ov.branches')}</span><strong>{fmt.num(d.active_branches, lang)}</strong></div>
        <div className="card stat"><span>{t('ov.staff')}</span><strong>{fmt.num(d.active_staff, lang)}</strong></div>
      </div>
    </>
  );
}
