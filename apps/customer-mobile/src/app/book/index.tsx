import { useMemo, useState } from 'react';
import { Alert, ScrollView, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { palette } from '@barber/design-system';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Avatar, Button, Card, Chip, EmptyState, ErrorView, IconTile, Input, Loading, PressableScale, Row, Screen, Section, Stepper, Text,
  cairoDate, errorMessage, formatDate, formatMoney, formatTime, haptic, useI18n, useTheme,
} from '@barber/mobile-core';
import { api } from '../../lib/api';
import { serviceIcon, serviceName, useSalonProfile, useServices, useStaff } from '../../lib/use-salon';
import { DateTile, minutes as mins } from '../../components/visit';

const DAYS_AHEAD = 14;

/** One-screen booking: branch → services → barber (or any) → day → slot → confirm. */
export default function Book() {
  const { t, lang } = useI18n();
  const theme = useTheme();
  const params = useLocalSearchParams<{ staff?: string }>();
  const qc = useQueryClient();
  const salon = useSalonProfile();
  const branches = salon.data?.branches ?? [];
  const [branchId, setBranchId] = useState<string | undefined>();
  const branch = branchId ?? (branches.length === 1 ? branches[0].id : undefined);
  const services = useServices(branch);
  const staff = useStaff(branch);
  const [serviceIds, setServiceIds] = useState<string[]>([]);
  const [staffId, setStaffId] = useState<string | undefined>(params.staff || undefined);
  const [day, setDay] = useState(cairoDate(0));
  const [slot, setSlot] = useState<string | undefined>();
  const [note, setNote] = useState('');
  const [barberTouched, setBarberTouched] = useState(!!params.staff);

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
      haptic.success();
      void qc.invalidateQueries({ queryKey: ['appointments'] });
      router.replace({ pathname: '/appointment/[id]', params: { id: a.id, booked: '1' } });
    },
    onError: (e) => { haptic.warning(); Alert.alert(errorMessage(e, t)); void slots.refetch(); setSlot(undefined); },
  });

  if (salon.isLoading) return <Loading />;
  if (salon.error) return <ErrorView error={salon.error} onRetry={salon.refetch} />;
  if (!salon.data?.allow_online_booking) return <Screen><EmptyState icon="calendar-outline" title={t('book.disabled')} /></Screen>;

  const toggle = (id: string) => {
    setSlot(undefined);
    setServiceIds((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
    if (staffId && !(staff.data?.find((s) => s.id === staffId)?.service_ids.includes(id))) setStaffId(undefined);
  };
  const barbers = staffId && !serviceIds.length ? (staff.data ?? []) : eligibleStaff;

  const step = !serviceIds.length ? 0 : slot ? 3 : barberTouched ? 2 : 1;

  return (
    <Screen>
      <Stepper steps={[t('book.step1'), t('book.step2'), t('book.step3'), t('book.step4')]} current={step} />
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
                <Row style={{ gap: theme.spacing.md }}>
                  <IconTile name={serviceIcon(s)} />
                  <View style={{ flex: 1 }}>
                    <Text bold>{serviceName(s, lang)}</Text>
                    <Text variant="caption" muted>{mins(s.duration_minutes, lang, t)}</Text>
                  </View>
                  <Text bold color={serviceIds.includes(s.id) ? theme.colors.primary : undefined} style={{ marginEnd: 18 }}>{formatMoney(s.price, lang)}</Text>
                </Row>
              </Card>
            ))}
          </Section>

          {!serviceIds.length ? <Text muted>{t('book.pickServiceFirst')}</Text> : null}

          {serviceIds.length || staffId ? (
            <Section title={t('book.barber')}>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: theme.spacing.md, paddingVertical: 4 }}>
                <PressableScale accessibilityRole="button" accessibilityState={{ selected: !staffId }} onPress={() => { setStaffId(undefined); setSlot(undefined); setBarberTouched(true); }}
                  style={{ alignItems: 'center', gap: 6, width: 76 }}>
                  <View style={{ width: 60, height: 60, borderRadius: 30, alignItems: 'center', justifyContent: 'center', backgroundColor: palette.ink, borderWidth: !staffId ? 3 : 0, borderColor: theme.colors.primary }}>
                    <Ionicons name="shuffle" size={26} color={palette.brass} />
                  </View>
                  <Text variant="caption" bold={!staffId} numberOfLines={1}>{t('common.any')}</Text>
                </PressableScale>
                {barbers.map((s) => (
                  <PressableScale key={s.id} accessibilityRole="button" accessibilityState={{ selected: s.id === staffId }} onPress={() => { setStaffId(s.id); setSlot(undefined); setBarberTouched(true); }}
                    style={{ alignItems: 'center', gap: 6, width: 76 }}>
                    <Avatar name={s.display_name} uri={s.photo_url} size={60} ring={s.id === staffId} />
                    <Text variant="caption" bold={s.id === staffId} numberOfLines={1}>{s.display_name}</Text>
                  </PressableScale>
                ))}
              </ScrollView>
            </Section>
          ) : null}

          {serviceIds.length ? (
            <Section title={t('book.time')}>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: theme.spacing.sm, paddingVertical: 4 }}>
                {days.map((d) => (
                  <PressableScale key={d} accessibilityRole="button" accessibilityState={{ selected: d === day }} onPress={() => { setDay(d); setSlot(undefined); setBarberTouched(true); }}>
                    <DateTile iso={`${d}T12:00:00+02:00`} size={56} selected={d === day} />
                  </PressableScale>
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
                <Text muted>{t('book.duration')}: {mins(minutes, lang, t)}</Text>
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
