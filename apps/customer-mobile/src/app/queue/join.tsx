import { useState } from 'react';
import { Alert } from 'react-native';
import { router } from 'expo-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button, Card, Chip, Loading, Row, Screen, Section, Text, errorMessage, formatMoney, useI18n } from '@barber/mobile-core';
import { api } from '../../lib/api';
import { serviceName, useSalonProfile, useServices, useStaff } from '../../lib/use-salon';

/** Walk-in queue: pick services and either a barber (customer choice) or let the salon assign one. */
export default function JoinQueue() {
  const { t, lang } = useI18n();
  const qc = useQueryClient();
  const salon = useSalonProfile();
  const branches = salon.data?.branches ?? [];
  const [branchId, setBranchId] = useState<string | undefined>();
  const branch = branchId ?? (branches.length === 1 ? branches[0].id : undefined);
  const services = useServices(branch);
  const staff = useStaff(branch);
  const [serviceIds, setServiceIds] = useState<string[]>([]);
  const [staffId, setStaffId] = useState<string | undefined>();
  const canChoose = salon.data?.queue_assignment_mode !== 'automatic';
  const eligible = (staff.data ?? []).filter((s) => serviceIds.every((id) => s.service_ids.includes(id)));

  const join = useMutation({
    mutationFn: () => api.queue.join({ branch_id: branch!, service_ids: serviceIds, requested_staff_id: staffId }),
    onSuccess: (e) => { void qc.invalidateQueries({ queryKey: ['queue'] }); router.replace(`/queue/${e.id}`); },
    onError: (e) => Alert.alert(errorMessage(e, t)),
  });

  if (salon.isLoading) return <Loading />;
  return (
    <Screen>
      {branches.length > 1 ? (
        <Section title={t('book.branch')}>
          <Row wrap>{branches.map((b) => <Chip key={b.id} label={b.name} selected={b.id === branch} onPress={() => { setBranchId(b.id); setServiceIds([]); setStaffId(undefined); }} />)}</Row>
        </Section>
      ) : null}
      {branch ? (
        <>
          <Section title={t('book.services')}>
            {services.data?.map((s) => (
              <Card key={s.id} selected={serviceIds.includes(s.id)} onPress={() => {
                setServiceIds((cur) => (cur.includes(s.id) ? cur.filter((x) => x !== s.id) : [...cur, s.id]));
                setStaffId(undefined);
              }}>
                <Row style={{ justifyContent: 'space-between' }}>
                  <Text bold>{serviceName(s, lang)}</Text>
                  <Text>{formatMoney(s.price, lang)}</Text>
                </Row>
              </Card>
            ))}
          </Section>
          {canChoose && serviceIds.length ? (
            <Section title={t('book.barber')}>
              <Row wrap>
                <Chip label={t('common.any')} selected={!staffId} onPress={() => setStaffId(undefined)} />
                {eligible.map((s) => <Chip key={s.id} label={s.display_name} selected={s.id === staffId} onPress={() => setStaffId(s.id)} />)}
              </Row>
            </Section>
          ) : null}
          <Button title={t('queue.join')} disabled={!serviceIds.length} loading={join.isPending} onPress={() => join.mutate()} testID="join" />
        </>
      ) : null}
    </Screen>
  );
}
