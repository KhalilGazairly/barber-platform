import { ReactNode } from 'react';
import {
  ActivityIndicator, Platform, ScrollView, StyleProp, Switch, Text as RNText, TextInput, TextInputProps, TextStyle, View, ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { statusTone, toneColor } from '@barber/design-system';
import { useI18n } from '../i18n';
import { useTheme } from './theme';
import { font } from './fonts';
import { PressableScale } from './motion';
import { BarberPole, EmptyState } from './brand';

type Variant = 'display' | 'headline' | 'title' | 'bodyLg' | 'body' | 'caption';

export function Text({ children, variant = 'body', muted, bold, color, style, numberOfLines, testID }: {
  children: ReactNode; variant?: Variant; muted?: boolean; bold?: boolean; color?: string; style?: StyleProp<TextStyle>; numberOfLines?: number; testID?: string;
}) {
  const t = useTheme();
  const { rtl } = useI18n();
  return (
    <RNText
      testID={testID}
      numberOfLines={numberOfLines}
      style={[{
        fontSize: t.type.size[variant], lineHeight: t.type.lineHeight[variant], color: color ?? (muted ? t.colors.textMuted : t.colors.text),
        ...font(bold || variant === 'headline' || variant === 'display' || variant === 'title' ? 'bold' : 'regular'),
        textAlign: rtl ? 'right' : 'left', writingDirection: rtl ? 'rtl' : 'ltr',
      }, style]}
    >
      {children}
    </RNText>
  );
}

export function Screen({ children, scroll = true, padded = true }: { children: ReactNode; scroll?: boolean; padded?: boolean }) {
  const t = useTheme();
  const inner = <View style={{ padding: padded ? t.spacing.lg : 0, gap: t.spacing.md, flexGrow: 1 }}>{children}</View>;
  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={{ flex: 1, backgroundColor: t.colors.background }}>
      {scroll ? <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexGrow: 1 }}>{inner}</ScrollView> : inner}
    </SafeAreaView>
  );
}

export function Card({ children, onPress, style, selected }: { children: ReactNode; onPress?: () => void; style?: StyleProp<ViewStyle>; selected?: boolean }) {
  const t = useTheme();
  const base: ViewStyle = {
    backgroundColor: t.colors.surface, borderRadius: t.radius.lg, padding: t.spacing.lg, gap: t.spacing.sm,
    borderWidth: selected ? 2 : 1, borderColor: selected ? t.colors.primary : t.colors.border,
  };
  if (!onPress) return <View style={[base, style]}>{children}</View>;
  return (
    <PressableScale accessibilityRole="button" onPress={onPress} style={[base, style]}>
      {children}
    </PressableScale>
  );
}

export function Button({ title, onPress, variant = 'primary', loading, disabled, testID }: {
  title: string; onPress: () => void; variant?: 'primary' | 'secondary' | 'danger' | 'ghost'; loading?: boolean; disabled?: boolean; testID?: string;
}) {
  const t = useTheme();
  const bg = variant === 'primary' ? t.colors.primary : variant === 'danger' ? t.colors.danger : variant === 'secondary' ? t.colors.surfaceAlt : 'transparent';
  const fg = variant === 'primary' ? t.colors.primaryText : variant === 'danger' ? '#fff' : t.colors.text;
  const off = disabled || loading;
  return (
    <PressableScale
      testID={testID} accessibilityRole="button" accessibilityState={{ disabled: !!off, busy: !!loading }} disabled={off} onPress={onPress}
      style={{
        backgroundColor: bg, borderRadius: t.radius.md, paddingVertical: t.spacing.md, paddingHorizontal: t.spacing.lg,
        alignItems: 'center', justifyContent: 'center', minHeight: 48, opacity: off ? 0.5 : 1,
        borderWidth: variant === 'ghost' ? 1 : 0, borderColor: t.colors.border,
      }}
    >
      {loading ? <ActivityIndicator color={fg} /> : <RNText style={{ color: fg, fontSize: t.type.size.bodyLg, ...font('bold') }}>{title}</RNText>}
    </PressableScale>
  );
}

export function Input({ label, error, ...props }: TextInputProps & { label: string; error?: string }) {
  const t = useTheme();
  const { rtl } = useI18n();
  return (
    <View style={{ gap: t.spacing.xs }}>
      <Text variant="caption" muted>{label}</Text>
      <TextInput
        accessibilityLabel={label} placeholderTextColor={t.colors.textMuted}
        style={{
          backgroundColor: t.colors.surface, borderWidth: 1, borderColor: error ? t.colors.danger : t.colors.border, borderRadius: t.radius.md,
          paddingHorizontal: t.spacing.md, paddingVertical: t.spacing.md, fontSize: t.type.size.bodyLg, color: t.colors.text, ...font(),
          textAlign: rtl ? 'right' : 'left', minHeight: 48,
        }}
        {...props}
      />
      {error ? <Text variant="caption" color={t.colors.danger}>{error}</Text> : null}
    </View>
  );
}

export function Chip({ label, selected, onPress }: { label: string; selected?: boolean; onPress?: () => void }) {
  const t = useTheme();
  return (
    <PressableScale
      accessibilityRole="button" accessibilityState={{ selected: !!selected }} onPress={onPress} scaleTo={0.94}
      style={{
        paddingVertical: t.spacing.sm, paddingHorizontal: t.spacing.md, borderRadius: t.radius.pill, borderWidth: 1,
        borderColor: selected ? t.colors.primary : t.colors.border, backgroundColor: selected ? t.colors.primary : t.colors.surface,
      }}
    >
      <RNText style={{ color: selected ? t.colors.primaryText : t.colors.text, ...font('medium') }}>{label}</RNText>
    </PressableScale>
  );
}

export function StatusBadge({ status }: { status: string }) {
  const t = useTheme();
  const { t: tr } = useI18n();
  const color = toneColor(statusTone[status] ?? 'neutral', t.colors);
  return (
    <View style={{ alignSelf: 'flex-start', paddingHorizontal: t.spacing.sm, paddingVertical: 2, borderRadius: t.radius.pill, backgroundColor: `${color}22` }}>
      <RNText style={{ color, fontSize: t.type.size.caption, ...font('bold') }}>{tr(`status.${status}`)}</RNText>
    </View>
  );
}

export function Row({ children, style, wrap }: { children: ReactNode; style?: StyleProp<ViewStyle>; wrap?: boolean }) {
  const t = useTheme();
  return <View style={[{ flexDirection: 'row', alignItems: 'center', gap: t.spacing.sm, flexWrap: wrap ? 'wrap' : 'nowrap' }, style]}>{children}</View>;
}

export function Loading() {
  const t = useTheme();
  return <View accessibilityLabel="loading" style={{ padding: t.spacing.xxl, alignItems: 'center' }}><BarberPole height={44} /></View>;
}

export function ErrorView({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const t = useTheme();
  const { t: tr } = useI18n();
  const e = error as { code?: string; message?: string };
  const key = e?.code ? `err.${e.code}` : '';
  const msg = key && tr(key) !== key ? tr(key) : e?.message || tr('common.error');
  return (
    <View style={{ padding: t.spacing.xl, gap: t.spacing.md, alignItems: 'center' }}>
      <Text muted style={{ textAlign: 'center' }}>{msg}</Text>
      {onRetry ? <Button title={tr('common.retry')} variant="secondary" onPress={onRetry} /> : null}
    </View>
  );
}

export function Empty({ text }: { text?: string }) {
  const { t: tr } = useI18n();
  return <EmptyState icon="cut-outline" title={text ?? tr('common.empty')} />;
}

export function Section({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  const t = useTheme();
  return (
    <View style={{ gap: t.spacing.sm }}>
      <Row style={{ justifyContent: 'space-between' }}><Text variant="title">{title}</Text>{action}</Row>
      {children}
    </View>
  );
}

/** A labelled on/off setting. */
export function SwitchRow({ label, hint, value, onValueChange, disabled, testID }: {
  label: string; hint?: string; value: boolean; onValueChange: (v: boolean) => void; disabled?: boolean; testID?: string;
}) {
  const t = useTheme();
  return (
    <Row style={{ justifyContent: 'space-between', gap: t.spacing.md, paddingVertical: t.spacing.xs }}>
      <View style={{ flex: 1 }}>
        <Text>{label}</Text>
        {hint ? <Text variant="caption" muted>{hint}</Text> : null}
      </View>
      <Switch
        testID={testID} accessibilityLabel={label} value={value} onValueChange={onValueChange} disabled={disabled}
        trackColor={{ true: t.colors.primary, false: t.colors.border }} thumbColor="#fff"
        // react-native-web colours the "on" thumb with its own prop
        {...(Platform.OS === 'web' ? ({ activeThumbColor: '#fff' } as object) : {})}
      />
    </Row>
  );
}

/** Mutually exclusive options shown as chips. */
export function Choice<V extends string | number>({ options, value, onChange }: { options: { value: V; label: string }[]; value: V | undefined; onChange: (v: V) => void }) {
  return <Row wrap>{options.map((o) => <Chip key={String(o.value)} label={o.label} selected={o.value === value} onPress={() => onChange(o.value)} />)}</Row>;
}
