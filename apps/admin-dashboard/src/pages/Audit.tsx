import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { fmt, useI18n } from '../lib/i18n';
import { ErrorBox, Loading, Pager, Table } from '../ui';

const PAGE_SIZE = 50;

export function AuditPage() {
  const { t, lang } = useI18n();
  const [page, setPage] = useState(1);
  const q = useQuery({ queryKey: ['platform', 'audit', page], queryFn: () => api.platform.auditLogs({ page, page_size: PAGE_SIZE }) });
  return (
    <>
      <h1>{t('nav.audit')}</h1>
      {q.isLoading ? <Loading /> : q.error ? <ErrorBox error={q.error} onRetry={() => void q.refetch()} /> : (
        <>
          <Table empty={!q.data?.items.length} head={[t('col.when'), t('col.action'), t('col.entity'), t('col.salon'), '']}>
            {q.data?.items.map((a) => (
              <tr key={a.id}>
                <td>{fmt.dateTime(a.created_at, lang)}</td>
                <td dir="ltr"><code>{a.action}</code></td>
                <td dir="ltr" className="small">{a.entity_type}{a.entity_id ? ` · ${a.entity_id.slice(0, 8)}` : ''}</td>
                <td dir="ltr" className="small">{a.target_salon_id?.slice(0, 8) ?? '—'}</td>
                <td dir="ltr" className="small muted"><code>{JSON.stringify(a.details)}</code></td>
              </tr>
            ))}
          </Table>
          <Pager page={page} pageSize={PAGE_SIZE} total={q.data?.meta.total ?? 0} onPage={setPage} />
        </>
      )}
    </>
  );
}
