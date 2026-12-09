import { useState } from 'react';
import { View } from 'react-native';
import { Control, Controller, FieldValues, Path } from 'react-hook-form';
import { z } from 'zod';
import { Input, Text, haptic, useI18n, useTheme } from '@barber/mobile-core';

/** Small neutral pill, e.g. "Inactive". */
export function StatusBadgeText({ label, tone = 'muted' }: { label: string; tone?: 'muted' | 'success' }) {
  const t = useTheme();
  const color = tone === 'success' ? t.colors.success : t.colors.textMuted;
  return (
    <View style={{ alignSelf: 'flex-start', paddingHorizontal: 8, paddingVertical: 1, borderRadius: 999, backgroundColor: `${color}22` }}>
      <Text variant="caption" bold color={color}>{label}</Text>
    </View>
  );
}

/** Text input bound to a react-hook-form field; errors carry an i18n key. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function Field<F extends FieldValues, O = any>({ control, name, label, numeric, multiline, testID, placeholder, secure }: {
  control: Control<F, unknown, O>; name: Path<F>; label: string; numeric?: 'int' | 'decimal'; multiline?: boolean; testID?: string; placeholder?: string; secure?: boolean;
}) {
  const { t } = useI18n();
  return (
    <Controller control={control} name={name} render={({ field, fieldState }) => (
      <Input
        label={label} value={field.value == null ? '' : String(field.value)} onChangeText={field.onChange} onBlur={field.onBlur}
        keyboardType={numeric === 'int' ? 'number-pad' : numeric === 'decimal' ? 'decimal-pad' : 'default'} multiline={multiline}
        placeholder={placeholder} secureTextEntry={secure} autoCapitalize={secure ? 'none' : undefined} testID={testID ?? String(name)} error={fieldState.error?.message ? t(fieldState.error.message) : undefined}
      />
    )} />
  );
}

/** Arabic-Indic digits typed on an Arabic keyboard become ASCII before validation. */
export const asciiDigits = (v: string) => v.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/[٫,]/g, '.').trim();

/** Form-side validators. Messages are i18n keys. */
export const v = {
  text: (msg: string, max = 120) => z.string().trim().min(1, msg).max(max, msg),
  optText: (max = 500) => z.string().trim().max(max),
  money: (msg: string) => z.string().transform(asciiDigits).refine((s) => /^\d{1,10}(\.\d{1,2})?$/.test(s), msg),
  int: (msg: string, min: number, max: number) => z.string().transform(asciiDigits).refine((s) => /^\d+$/.test(s) && +s >= min && +s <= max, msg).transform(Number),
  optInt: (msg: string, min: number, max: number) =>
    z.string().transform(asciiDigits).refine((s) => s === '' || (/^\d+$/.test(s) && +s >= min && +s <= max), msg).transform((s) => (s === '' ? undefined : Number(s))),
  date: (msg: string) => z.string().transform(asciiDigits).refine((s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)), msg),
};

/** "Saved" confirmation shown under a save button for a moment. */
export function useSavedFlash(): [boolean, () => void] {
  const [on, setOn] = useState(false);
  return [on, () => { haptic.success(); setOn(true); setTimeout(() => setOn(false), 2500); }];
}
export function SavedNote({ show }: { show: boolean }) {
  const t = useTheme();
  const { t: tr } = useI18n();
  return show ? <Text color={t.colors.success} style={{ textAlign: 'center' }} testID="saved">{tr('setup.saved')} ✓</Text> : null;
}
