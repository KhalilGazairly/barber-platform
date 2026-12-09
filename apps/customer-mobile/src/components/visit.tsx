import { View } from 'react-native';
import { palette } from '@barber/design-system';
import { Text, font, formatDate, formatNumber, useI18n, useTheme } from '@barber/mobile-core';

/** A calendar leaf: weekday above, day number large, month below. */
export function DateTile({ iso, size = 64, selected }: { iso: string; size?: number; selected?: boolean }) {
  const { lang } = useI18n();
  const t = useTheme();
  const day = formatDate(iso, lang, { day: 'numeric' });
  const fg = selected ? palette.ink : t.colors.text;
  return (
    <View style={{
      width: size, minHeight: size * 1.08, borderRadius: 14, overflow: 'hidden', alignItems: 'center',
      backgroundColor: selected ? palette.brass : t.colors.surface, borderWidth: selected ? 0 : 1, borderColor: t.colors.border,
    }}>
      <View style={{ alignSelf: 'stretch', backgroundColor: selected ? palette.brassDark : palette.oxblood, paddingVertical: 2 }}>
        <Text variant="caption" color={palette.paper} style={{ textAlign: 'center', ...font('medium') }}>{formatDate(iso, lang, { weekday: 'short' })}</Text>
      </View>
      <Text color={fg} style={{ ...font('bold'), fontSize: size * 0.38, lineHeight: size * 0.52, textAlign: 'center' }}>{day}</Text>
      <Text variant="caption" color={fg} style={{ textAlign: 'center', marginTop: -4, marginBottom: 4 }}>{formatDate(iso, lang, { month: 'short' })}</Text>
    </View>
  );
}

/** Ticket perforation: a dashed rule with a half-circle notch cut into each edge. */
export function Perforation({ background }: { background: string }) {
  const t = useTheme();
  return (
    <View style={{ height: 24, justifyContent: 'center', marginHorizontal: -t.spacing.lg }}>
      <View style={{ position: 'absolute', left: -12, width: 24, height: 24, borderRadius: 12, backgroundColor: background }} />
      <View style={{ marginHorizontal: 18, borderTopWidth: 2, borderStyle: 'dashed', borderColor: t.colors.border }} />
      <View style={{ position: 'absolute', right: -12, width: 24, height: 24, borderRadius: 12, backgroundColor: background }} />
    </View>
  );
}

export const minutes = (n: number, lang: 'ar' | 'en', t: (k: string, v?: Record<string, string | number>) => string) => t('common.minutes', { n: formatNumber(n, lang) });
