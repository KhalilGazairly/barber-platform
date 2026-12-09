import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { fmt, useI18n } from '../lib/i18n';
import { Badge, ErrorBox, Loading, Pager, Table } from '../ui';

const PAGE_SIZE = 25;

/** Subscription payments are recorded from the Salons page (manual/offline collection). */
export function PaymentsPage() {
  const { t, lang } = useI18n();
  const [page, setPage] = useState(1);
  const q = useQuery({ queryKey: ['platform', 'payments', page], queryFn: () => api.platform.payments({ page, page_size: PAGE_SIZE }) });
  return (
    <>
      <h1>{t('nav.payments')}</h1>
      {q.isLoading ? <Loading /> : q.error ? <ErrorBox error={q.error} onRetry={() => void q.refetch()} /> : (
        <>
          <Table empty={!q.data?.items.length} head={[t('col.paidAt'), t('col.salon'), t('col.amount'), t('col.method'), t('col.reference'), t('col.period'), t('col.status')]}>
            {q.data?.items.map((p) => (
              <tr key={p.id}>
                <td>{fmt.dateTime(p.paid_at, lang)}</td>
                <td>{p.salons.name}</td>
                <td><strong>{fmt.money(p.amount, lang)}</strong></td>
                <td>{t(`pay.${p.method}`)}</td>
                <td dir="ltr">{p.reference ?? '—'}</td>
                <td>{fmt.date(p.period_start, lang)} – {fmt.date(p.period_end, lang)}</td>
                <td><Badge status={p.status} /></td>
              </tr>
            ))}
          </Table>
          <Pager page={page} pageSize={PAGE_SIZE} total={q.data?.meta.total ?? 0} onPage={setPage} />
        </>
      )}
    </>
  );
}
