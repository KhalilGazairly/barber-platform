import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Chip, ErrorView, Loading, Row, Screen, Section, Text, errorMessage, haptic, useI18n, useTheme } from '@barber/mobile-core';
import { api } from '../../lib/api';
import { useSession } from '../../lib/session';
import { useBranches } from '../../lib/use-catalog';
import { DayPeriods, HoursEditor, daysValid, fromDays, toDays } from '../../components/hours-editor';
import { SavedNote, useSavedFlash } from '../../components/setup-ui';

/** Opening hours of a branch. Bookable time is the overlap of these and each barber's own hours. */
export default function BranchHours() {
  const { t } = useI18n();
  const theme = useTheme();
  const s = useSession();
  const qc = useQueryClient();
  const branches = useBranches();
  const [branchId, setBranchId] = useState<string | null>(s.branchId);
  const q = useQuery({ queryKey: ['branch', branchId], queryFn: () => api.branches.get(branchId!), enabled: !!branchId });
  const [days, setDays] = useState<DayPeriods>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, flash] = useSavedFlash();
  useEffect(() => { if (q.data) setDays(toDays(q.data.working_hours)); }, [q.data]);

  const save = async () => {
    setError(null);
    if (!daysValid(days)) return setError(t('hours.invalid'));
    setBusy(true);
    try {
      await api.branches.update(branchId!, { working_hours: fromDays(days) });
      flash();
      await qc.invalidateQueries({ queryKey: ['branch', branchId] });
    } catch (e) {
      haptic.warning();
      setError(errorMessage(e, t));
    } finally {
      setBusy(false);
    }
  };

  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorView error={q.error} onRetry={q.refetch} />;
  const list = (branches.data ?? []).filter((b) => b.is_active);
  return (
    <Screen>
      {list.length > 1 && !s.membership?.branch_id ? (
        <Section title={t('branch.title')}>
          <Row wrap>{list.map((b) => <Chip key={b.id} label={b.name} selected={b.id === branchId} onPress={() => setBranchId(b.id)} />)}</Row>
        </Section>
      ) : null}
      <HoursEditor value={days} onChange={setDays} />
      {error ? <Text color={theme.colors.danger} testID="error">{error}</Text> : null}
      <Button title={t('common.save')} onPress={save} loading={busy} testID="save" />
      <SavedNote show={saved} />
    </Screen>
  );
}
