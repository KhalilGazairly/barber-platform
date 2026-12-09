import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { fmt, useI18n } from '../lib/i18n';
import { Badge, ErrorBox, Loading, Table } from '../ui';

/** Platform admins are created with the admin:create script (see DEPLOYMENT.md). */
export function UsersPage() {
  const { t, lang } = useI18n();
  const q = useQuery({ queryKey: ['platform', 'users'], queryFn: api.platform.users });
  return (
    <>
      <h1>{t('nav.users')}</h1>
      {q.isLoading ? <Loading /> : q.error ? <ErrorBox error={q.error} onRetry={() => void q.refetch()} /> : (
        <Table empty={!q.data?.length} head={[t('col.name'), t('col.phone'), t('col.status'), t('col.lastLogin'), t('col.created')]}>
          {q.data?.map((u) => (
            <tr key={u.id}>
              <td>{u.full_name}</td>
              <td dir="ltr">{u.phone_normalized}</td>
              <td><Badge status={u.status} /></td>
              <td>{u.last_login_at ? fmt.dateTime(u.last_login_at, lang) : '—'}</td>
              <td>{fmt.date(u.created_at, lang)}</td>
            </tr>
          ))}
        </Table>
      )}
    </>
  );
}
