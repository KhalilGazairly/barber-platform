import { View } from 'react-native';
import { useEffect, useState } from 'react';
import { router, useLocalSearchParams, useNavigation } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  Button, Chip, ErrorView, Input, Loading, Row, Screen, Section, SwitchRow, Text, errorMessage, haptic, useI18n, useTheme,
} from '@barber/mobile-core';
import { api } from '../../../lib/api';
import { useSession } from '../../../lib/session';
import { svcName } from '../../../lib/use-catalog';
import { Field, v } from '../../../components/setup-ui';

const schema = z.object({
  name_ar: v.text('svc.invalidName'),
  name_en: v.optText(120),
  description: v.optText(1000),
  default_price: v.money('svc.invalidPrice'),
  default_duration_minutes: v.int('svc.invalidDuration', 5, 600),
  category_id: z.string().nullable(),
  is_bookable_online: z.boolean(),
  is_active: z.boolean(),
});
type FormIn = z.input<typeof schema>;
type FormOut = z.output<typeof schema>;

/** Create (id = "new") or edit a service. */
export default function ServiceForm() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const isNew = id === 'new';
  const { t, lang } = useI18n();
  const theme = useTheme();
  const nav = useNavigation();
  const s = useSession();
  const qc = useQueryClient();
  const salonId = s.membership?.salon_id;
  const all = useQuery({ queryKey: ['services', salonId, 'all'], queryFn: api.services.all });
  const cats = useQuery({ queryKey: ['service-categories', salonId], queryFn: api.services.categories });
  const existing = all.data?.find((x) => x.id === id);
  const [newCat, setNewCat] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const { control, handleSubmit, reset, formState } = useForm<FormIn, unknown, FormOut>({
    resolver: zodResolver(schema),
    defaultValues: { name_ar: '', name_en: '', description: '', default_price: '', default_duration_minutes: '30', category_id: null, is_bookable_online: true, is_active: true },
  });
  useEffect(() => { nav.setOptions({ title: isNew ? t('svc.new') : t('svc.edit') }); }, [nav, isNew, t]);
  useEffect(() => {
    if (existing) reset({
      name_ar: existing.name_ar, name_en: existing.name_en ?? '', description: existing.description ?? '', default_price: String(existing.default_price),
      default_duration_minutes: String(existing.default_duration_minutes), category_id: existing.category_id, is_bookable_online: existing.is_bookable_online, is_active: existing.is_active,
    });
  }, [existing, reset]);

  const addCategory = useMutation({
    mutationFn: (name_ar: string) => api.services.createCategory({ name_ar }),
    onSuccess: () => { setNewCat(null); void qc.invalidateQueries({ queryKey: ['service-categories'] }); },
    onError: (e) => setError(errorMessage(e, t)),
  });

  const save = handleSubmit(async (f) => {
    setError(null);
    try {
      const body = {
        name_ar: f.name_ar, default_price: f.default_price, default_duration_minutes: f.default_duration_minutes, is_bookable_online: f.is_bookable_online,
      };
      if (isNew) {
        await api.services.create({ ...body, name_en: f.name_en || undefined, description: f.description || undefined, category_id: f.category_id ?? undefined });
      } else {
        await api.services.update(id, { ...body, name_en: f.name_en || null, description: f.description || null, category_id: f.category_id, is_active: f.is_active });
      }
      haptic.success();
      await qc.invalidateQueries({ queryKey: ['services'] });
      router.back();
    } catch (e) {
      haptic.warning();
      setError(errorMessage(e, t));
    }
  });

  if (!isNew && all.isLoading) return <Loading />;
  if (!isNew && all.error) return <ErrorView error={all.error} onRetry={all.refetch} />;

  return (
    <Screen>
      <Field control={control} name="name_ar" label={t('svc.nameAr')} testID="svc-name" />
      <Field control={control} name="name_en" label={t('svc.nameEn')} />
      <Row style={{ alignItems: 'flex-start' }}>
        <View style={{ flex: 1 }}><Field control={control} name="default_price" label={t('svc.price')} numeric="decimal" testID="svc-price" /></View>
        <View style={{ flex: 1 }}><Field control={control} name="default_duration_minutes" label={t('svc.duration')} numeric="int" testID="svc-duration" /></View>
      </Row>
      <Section title={t('svc.category')}>
        <Controller control={control} name="category_id" render={({ field }) => (
          <Row wrap>
            <Chip label={t('svc.noCategory')} selected={!field.value} onPress={() => field.onChange(null)} />
            {(cats.data ?? []).map((c) => <Chip key={c.id} label={svcName(c, lang)} selected={field.value === c.id} onPress={() => field.onChange(c.id)} />)}
            {newCat === null ? <Chip label={`+ ${t('svc.newCategory')}`} onPress={() => setNewCat('')} /> : null}
          </Row>
        )} />
        {newCat !== null ? (
          <Row style={{ alignItems: 'flex-end' }}>
            <View style={{ flex: 1 }}><Input label={t('svc.newCategory')} value={newCat} onChangeText={setNewCat} autoFocus testID="category-name" /></View>
            <Button title={t('setup.add')} variant="secondary" disabled={!newCat.trim()} loading={addCategory.isPending} onPress={() => addCategory.mutate(newCat.trim())} />
          </Row>
        ) : null}
      </Section>
      <Field control={control} name="description" label={t('svc.description')} multiline />
      <Controller control={control} name="is_bookable_online" render={({ field }) => (
        <SwitchRow label={t('svc.online')} value={field.value} onValueChange={field.onChange} />
      )} />
      {!isNew ? (
        <Controller control={control} name="is_active" render={({ field }) => (
          <SwitchRow label={t('svc.activeLabel')} hint={t('svc.activeHint')} value={field.value} onValueChange={field.onChange} testID="svc-active" />
        )} />
      ) : null}
      {error ? <Text color={theme.colors.danger} testID="error">{error}</Text> : null}
      <Button title={t('common.save')} onPress={save} loading={formState.isSubmitting} testID="save" />
    </Screen>
  );
}
