import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { fmt, useI18n } from '../lib/i18n';
import { Badge, ErrorBox, Loading, Pager, Table } from '../ui';

const PAGE_SIZE = 25;

export function SubscriptionsPage() {
  const { t, lang } = useI18n();
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const q = useQuery({ queryKey: ['platform', 'subscriptions', status, page], queryFn: () => api.platform.subscriptions({ status: status || undefined, page, page_size: PAGE_SIZE }) });
  return (
    <>
      <h1>{t('nav.subscriptions')}</h1>
      <div className="toolbar">
        <select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} aria-label={t('col.status')}>
          <option value="">{t('salons.all')}</option>
          {['trial', 'active', 'past_due', 'cancelled', 'expired'].map((s) => <option key={s} value={s}>{t(`status.${s}`)}</option>)}
        </select>
      </div>
      {q.isLoading ? <Loading /> : q.error ? <ErrorBox error={q.error} onRetry={() => void q.refetch()} /> : (
        <>
          <Table empty={!q.data?.items.length} head={[t('col.salon'), t('col.plan'), t('col.status'), t('col.period'), t('col.trial')]}>
            {q.data?.items.map((s) => (
              <tr key={s.id}>
                <td>{s.salons.name} <Badge status={s.salons.status} /></td>
                <td>{s.plan_snapshot ? `${lang === 'ar' ? s.plan_snapshot.name_ar : s.plan_snapshot.name_en} · ${fmt.money(s.plan_snapshot.price_monthly, lang)}` : '—'}</td>
                <td><Badge status={s.status} /></td>
                <td>{fmt.date(s.current_period_start, lang)} – {fmt.date(s.current_period_end, lang)}</td>
                <td>{s.trial_ends_at ? fmt.date(s.trial_ends_at, lang) : '—'}</td>
              </tr>
            ))}
          </Table>
          <Pager page={page} pageSize={PAGE_SIZE} total={q.data?.meta.total ?? 0} onPage={setPage} />
        </>
      )}
    </>
  );
}
