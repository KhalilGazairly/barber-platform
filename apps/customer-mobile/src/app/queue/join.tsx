import { useState } from 'react';
import { Alert, ScrollView, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { palette } from '@barber/design-system';
import { router } from 'expo-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Avatar, Button, Card, Chip, IconTile, Loading, PressableScale, Row, Screen, Section, Text, errorMessage, formatMoney, haptic, useI18n, useTheme,
} from '@barber/mobile-core';
import { api } from '../../lib/api';
import { serviceIcon, serviceName, useSalonProfile, useServices, useStaff } from '../../lib/use-salon';

/** Walk-in queue: pick services and either a barber (customer choice) or let the salon assign one. */
export default function JoinQueue() {
  const { t, lang } = useI18n();
  const theme = useTheme();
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
    onSuccess: (e) => { haptic.success(); void qc.invalidateQueries({ queryKey: ['queue'] }); router.replace(`/queue/${e.id}`); },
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
                <Row style={{ gap: theme.spacing.md }}>
                  <IconTile name={serviceIcon(s)} />
                  <Text bold style={{ flex: 1 }}>{serviceName(s, lang)}</Text>
                  <Text bold>{formatMoney(s.price, lang)}</Text>
                  <Ionicons name={serviceIds.includes(s.id) ? 'checkmark-circle' : 'ellipse-outline'} size={24}
                    color={serviceIds.includes(s.id) ? theme.colors.primary : theme.colors.border} />
                </Row>
              </Card>
            ))}
          </Section>
          {canChoose && serviceIds.length ? (
            <Section title={t('book.barber')}>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: theme.spacing.md, paddingVertical: 4 }}>
                <PressableScale accessibilityRole="button" accessibilityState={{ selected: !staffId }} onPress={() => setStaffId(undefined)} style={{ alignItems: 'center', gap: 6, width: 76 }}>
                  <View style={{ width: 60, height: 60, borderRadius: 30, alignItems: 'center', justifyContent: 'center', backgroundColor: palette.ink, borderWidth: !staffId ? 3 : 0, borderColor: theme.colors.primary }}>
                    <Ionicons name="shuffle" size={26} color={palette.brass} />
                  </View>
                  <Text variant="caption" bold={!staffId} numberOfLines={1}>{t('common.any')}</Text>
                </PressableScale>
                {eligible.map((s) => (
                  <PressableScale key={s.id} accessibilityRole="button" accessibilityState={{ selected: s.id === staffId }} onPress={() => setStaffId(s.id)} style={{ alignItems: 'center', gap: 6, width: 76 }}>
                    <Avatar name={s.display_name} uri={s.photo_url} size={60} ring={s.id === staffId} />
                    <Text variant="caption" bold={s.id === staffId} numberOfLines={1}>{s.display_name}</Text>
                  </PressableScale>
                ))}
              </ScrollView>
            </Section>
          ) : null}
          <Button title={t('queue.join')} disabled={!serviceIds.length} loading={join.isPending} onPress={() => join.mutate()} testID="join" />
        </>
      ) : null}
    </Screen>
  );
}
