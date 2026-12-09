import { useMemo, useState } from 'react';
import { Alert, ScrollView } from 'react-native';
import { router } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Button, Card, Chip, Empty, ErrorView, Input, Loading, Row, Screen, Section, Text,
  cairoDate, errorMessage, formatDate, formatMoney, formatTime, useI18n,
} from '@barber/mobile-core';
import { api } from '../../lib/api';
import { serviceName, useSalonProfile, useServices, useStaff } from '../../lib/use-salon';

const DAYS_AHEAD = 14;

/** One-screen booking: branch → services → barber (or any) → day → slot → confirm. */
export default function Book() {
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
  const [day, setDay] = useState(cairoDate(0));
  const [slot, setSlot] = useState<string | undefined>();
  const [note, setNote] = useState('');

  const days = useMemo(() => Array.from({ length: DAYS_AHEAD }, (_, i) => cairoDate(i)), []);
  const eligibleStaff = (staff.data ?? []).filter((s) => serviceIds.every((id) => s.service_ids.includes(id)));
  const chosen = (services.data ?? []).filter((s) => serviceIds.includes(s.id));
  const total = chosen.reduce((a, s) => a + Number(s.price), 0);
  const minutes = chosen.reduce((a, s) => a + s.duration_minutes, 0);

  const slots = useQuery({
    queryKey: ['availability', branch, day, serviceIds, staffId],
    queryFn: () => api.booking.availability({ branch_id: branch!, date: day, service_ids: serviceIds, staff_id: staffId }),
    enabled: !!branch && serviceIds.length > 0,
  });

  const book = useMutation({
    mutationFn: () => api.booking.book({ branch_id: branch!, service_ids: serviceIds, staff_id: staffId, starts_at: slot!, customer_note: note.trim() || undefined }),
    onSuccess: (a) => {
      void qc.invalidateQueries({ queryKey: ['appointments'] });
      Alert.alert(t('book.done'));
      router.replace(`/appointment/${a.id}`);
    },
    onError: (e) => { Alert.alert(errorMessage(e, t)); void slots.refetch(); setSlot(undefined); },
  });

  if (salon.isLoading) return <Loading />;
  if (salon.error) return <ErrorView error={salon.error} onRetry={salon.refetch} />;
  if (!salon.data?.allow_online_booking) return <Screen><Empty text={t('book.disabled')} /></Screen>;

  const toggle = (id: string) => {
    setSlot(undefined);
    setServiceIds((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
    if (staffId && !(staff.data?.find((s) => s.id === staffId)?.service_ids.includes(id))) setStaffId(undefined);
  };

  return (
    <Screen>
      {branches.length > 1 ? (
        <Section title={t('book.branch')}>
          <Row wrap>{branches.map((b) => <Chip key={b.id} label={b.name} selected={b.id === branch} onPress={() => { setBranchId(b.id); setServiceIds([]); setStaffId(undefined); setSlot(undefined); }} />)}</Row>
        </Section>
      ) : null}

      {branch ? (
        <>
          <Section title={t('book.services')}>
            {services.isLoading ? <Loading /> : services.data?.map((s) => (
              <Card key={s.id} selected={serviceIds.includes(s.id)} onPress={() => toggle(s.id)}>
                <Row style={{ justifyContent: 'space-between' }}>
                  <Text bold>{serviceName(s, lang)}</Text>
                  <Text>{formatMoney(s.price, lang)}</Text>
                </Row>
                <Text muted>{t('common.minutes', { n: s.duration_minutes })}</Text>
              </Card>
            ))}
          </Section>

          {serviceIds.length ? (
            <Section title={t('book.barber')}>
              <Row wrap>
                <Chip label={t('common.any')} selected={!staffId} onPress={() => { setStaffId(undefined); setSlot(undefined); }} />
                {eligibleStaff.map((s) => <Chip key={s.id} label={s.display_name} selected={s.id === staffId} onPress={() => { setStaffId(s.id); setSlot(undefined); }} />)}
              </Row>
            </Section>
          ) : null}

          {serviceIds.length ? (
            <Section title={t('book.time')}>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                {days.map((d) => (
                  <Chip key={d} selected={d === day} onPress={() => { setDay(d); setSlot(undefined); }}
                    label={formatDate(`${d}T12:00:00+02:00`, lang, { weekday: 'short', day: 'numeric', month: 'short' })} />
                ))}
              </ScrollView>
              {slots.isLoading ? <Loading /> : slots.error ? <ErrorView error={slots.error} onRetry={slots.refetch} />
                : !slots.data?.slots.length ? <Text muted>{t('book.noSlots')}</Text> : (
                  <Row wrap>
                    {slots.data.slots.map((s) => (
                      <Chip key={s.starts_at} label={formatTime(s.starts_at, lang)} selected={s.starts_at === slot} onPress={() => setSlot(s.starts_at)} />
                    ))}
                  </Row>
                )}
            </Section>
          ) : null}

          {slot ? (
            <Section title={t('book.summary')}>
              <Card>
                <Text bold>{formatDate(slot, lang)} · {formatTime(slot, lang)}</Text>
                <Text muted>{chosen.map((s) => serviceName(s, lang)).join('، ')}</Text>
                <Text muted>{t('book.duration')}: {t('common.minutes', { n: minutes })}</Text>
                <Text bold>{t('book.total')}: {formatMoney(total, lang)}</Text>
              </Card>
              <Input label={t('book.note')} value={note} onChangeText={setNote} maxLength={500} multiline />
              <Button title={t('book.confirm')} loading={book.isPending} onPress={() => book.mutate()} testID="confirm" />
            </Section>
          ) : null}
        </>
      ) : null}
    </Screen>
  );
}
