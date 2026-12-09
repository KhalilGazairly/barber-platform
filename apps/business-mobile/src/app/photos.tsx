import { useState } from 'react';
import { Platform, View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PERMISSIONS } from '@barber/shared-types';
import type { UploadFile } from '@barber/api-client';
import {
  Avatar, BarberPole, Button, Card, ErrorView, Loading, Row, SalonMark, Screen, Section, Text,
  confirmAction, errorMessage, haptic, notify, useI18n, useTheme,
} from '@barber/mobile-core';
import { api } from '../lib/api';
import { useSession } from '../lib/session';
import { pickSquareImage } from '../lib/pick-image';

type Target = { kind: 'logo' } | { kind: 'staff'; id: string };
const keyOf = (t: Target) => (t.kind === 'logo' ? 'logo' : t.id);

/** Salon logo and barber photos: what customers see in the booking app. */
export default function Photos() {
  const { t } = useI18n();
  const theme = useTheme();
  const s = useSession();
  const qc = useQueryClient();
  const canLogo = s.can(PERMISSIONS.SALON_UPDATE);
  const canStaff = s.can(PERMISSIONS.STAFF_MANAGE);
  const salon = useQuery({ queryKey: ['salon', 'current', s.membership?.salon_id], queryFn: api.salon.current, enabled: canLogo });
  const staff = useQuery({ queryKey: ['staff', s.membership?.salon_id, 'all'], queryFn: () => api.staff.list(), enabled: canStaff });
  // the picked picture shows at once while it uploads
  const [preview, setPreview] = useState<Record<string, string>>({});

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['salon'] });
    void qc.invalidateQueries({ queryKey: ['staff'] });
  };
  const done = (target: Target) => setPreview(({ [keyOf(target)]: _, ...rest }) => rest);

  const upload = useMutation({
    mutationFn: async ({ target, file }: { target: Target; file: UploadFile }): Promise<void> => {
      if (target.kind === 'logo') await api.salon.setLogo(file);
      else await api.staff.setPhoto(target.id, file);
    },
    onSuccess: (_r, v) => { haptic.success(); done(v.target); refresh(); },
    onError: (e, v) => { haptic.warning(); done(v.target); notify(errorMessage(e, t)); },
  });
  const remove = useMutation({
    mutationFn: async (target: Target): Promise<void> => {
      if (target.kind === 'logo') await api.salon.removeLogo();
      else await api.staff.removePhoto(target.id);
    },
    onSuccess: refresh,
    onError: (e) => notify(errorMessage(e, t)),
  });

  const choose = async (target: Target, source: 'library' | 'camera') => {
    const picked = await pickSquareImage(source);
    if (picked === 'denied') return notify(t('photos.denied'));
    if (!picked) return;
    setPreview((p) => ({ ...p, [keyOf(target)]: picked.previewUri }));
    upload.mutate({ target, file: picked.file });
  };
  const askRemove = async (target: Target) => {
    if (await confirmAction(t('photos.removeConfirm'), '', { ok: t('photos.remove'), cancel: t('common.cancel') })) remove.mutate(target);
  };
  const busy = (target: Target) => (upload.isPending && keyOf(upload.variables!.target) === keyOf(target)) || (remove.isPending && keyOf(remove.variables!) === keyOf(target));

  const actions = (target: Target, has: boolean) => (
    <Row wrap style={{ gap: theme.spacing.sm }}>
      <Button title={t('photos.choose')} variant="secondary" disabled={busy(target)} onPress={() => void choose(target, 'library')}
        testID={target.kind === 'logo' ? 'logo-choose' : `photo-choose-${target.id}`} />
      {Platform.OS !== 'web' ? <Button title={t('photos.camera')} variant="ghost" disabled={busy(target)} onPress={() => void choose(target, 'camera')} /> : null}
      {has ? <Button title={t('photos.remove')} variant="ghost" disabled={busy(target)} onPress={() => void askRemove(target)} /> : null}
    </Row>
  );
  const uploading = (target: Target, radius: number) => busy(target)
    ? <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.35)', borderRadius: radius }}><BarberPole height={28} /></View>
    : null;

  if (!canLogo && !canStaff) return <Screen><ErrorView error={{ code: 'FORBIDDEN' }} /></Screen>;
  if ((canLogo && salon.isLoading) || (canStaff && staff.isLoading)) return <Loading />;

  return (
    <Screen>
      <Text muted>{t('photos.hint')}</Text>
      {canLogo && salon.data ? (
        <Section title={t('photos.logo')}>
          <Card>
            <Row style={{ gap: theme.spacing.lg }}>
              <View>
                <SalonMark name={salon.data.name} uri={preview.logo ?? salon.data.logo_url} size={88} />
                {uploading({ kind: 'logo' }, 24)}
              </View>
              <View style={{ flex: 1, gap: theme.spacing.sm }}>
                <Text bold>{salon.data.name}</Text>
                {actions({ kind: 'logo' }, !!salon.data.logo_url)}
              </View>
            </Row>
          </Card>
        </Section>
      ) : null}

      {canStaff ? (
        <Section title={t('photos.barbers')}>
          {staff.error ? <ErrorView error={staff.error} onRetry={staff.refetch} /> : staff.data?.filter((m) => m.status !== 'terminated').map((m) => (
            <Card key={m.id}>
              <Row style={{ gap: theme.spacing.lg }}>
                <View>
                  <Avatar name={m.display_name} uri={preview[m.id] ?? m.photo_url} size={72} />
                  {uploading({ kind: 'staff', id: m.id }, 36)}
                </View>
                <View style={{ flex: 1, gap: theme.spacing.sm }}>
                  <Text bold>{m.display_name}</Text>
                  {actions({ kind: 'staff', id: m.id }, !!m.photo_url)}
                </View>
              </Row>
            </Card>
          ))}
        </Section>
      ) : null}
    </Screen>
  );
}
