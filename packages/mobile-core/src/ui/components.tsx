import { ReactNode, useState } from 'react';
import {
  ActivityIndicator, Platform, ScrollView, StyleProp, Switch, Text as RNText, TextInput, TextInputProps, TextStyle, View, ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { palette, statusTone, toneColor } from '@barber/design-system';
import { formatNumber } from '../format';
import { useI18n } from '../i18n';
import { useTheme } from './theme';
import { displayFont, font } from './fonts';
import { PressableScale } from './motion';
import { BarberPole, EmptyState } from './brand';
import { Ionicons } from '@expo/vector-icons';

type Variant = 'display' | 'headline' | 'title' | 'bodyLg' | 'body' | 'caption';
/** Titles and headings are set in the serif display face, like the shop's sign. */
const SERIF = new Set<Variant>(['display', 'headline', 'title']);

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
        ...(SERIF.has(variant) ? displayFont() : font(bold ? 'bold' : 'regular')),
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
    backgroundColor: selected ? t.colors.primarySoft : t.colors.surface, borderRadius: t.radius.lg, padding: t.spacing.lg, gap: t.spacing.sm,
    borderWidth: 1, borderColor: selected ? t.colors.primary : t.colors.border,
  };
  // A gold tick in the corner marks the chosen card, as in a booking step.
  const tick = selected ? (
    <View style={{ position: 'absolute', top: 8, end: 8, width: 20, height: 20, borderRadius: 10, backgroundColor: t.colors.primary, alignItems: 'center', justifyContent: 'center' }}>
      <Ionicons name="checkmark" size={14} color={t.colors.primaryText} />
    </View>
  ) : null;
  if (!onPress) return <View style={[base, style]}>{children}{tick}</View>;
  return (
    <PressableScale accessibilityRole="button" accessibilityState={{ selected: !!selected }} onPress={onPress} style={[base, style]}>
      {children}{tick}
    </PressableScale>
  );
}

export function Button({ title, onPress, variant = 'primary', loading, disabled, testID }: {
  title: string; onPress: () => void; variant?: 'primary' | 'secondary' | 'danger' | 'ghost'; loading?: boolean; disabled?: boolean; testID?: string;
}) {
  const t = useTheme();
  // primary: gold leaf; secondary: gold outline; ghost: quiet outline; danger: red.
  const bg = variant === 'primary' ? t.colors.primary : variant === 'danger' ? t.colors.danger : 'transparent';
  const fg = variant === 'primary' ? t.colors.primaryText : variant === 'danger' ? '#fff' : variant === 'secondary' ? t.colors.primary : t.colors.text;
  const border = variant === 'secondary' ? t.colors.primary : variant === 'ghost' ? t.colors.border : 'transparent';
  const off = disabled || loading;
  return (
    <PressableScale
      testID={testID} accessibilityRole="button" accessibilityState={{ disabled: !!off, busy: !!loading }} disabled={off} onPress={onPress}
      style={{
        backgroundColor: bg, borderRadius: t.radius.md, paddingVertical: t.spacing.md, paddingHorizontal: t.spacing.lg,
        alignItems: 'center', justifyContent: 'center', minHeight: 48, opacity: off ? 0.45 : 1, borderWidth: 1, borderColor: border,
      }}
    >
      {loading ? <ActivityIndicator color={fg} /> : <RNText style={{ color: fg, fontSize: t.type.size.body, ...font('bold') }}>{title}</RNText>}
    </PressableScale>
  );
}

export function Input({ label, error, onFocus, onBlur, ...props }: TextInputProps & { label: string; error?: string }) {
  const t = useTheme();
  const { rtl } = useI18n();
  const [focused, setFocused] = useState(false);
  return (
    <View style={{ gap: t.spacing.xs }}>
      <Text variant="caption" muted>{label}</Text>
      <TextInput
        accessibilityLabel={label} placeholderTextColor={t.colors.textMuted}
        onFocus={(e) => { setFocused(true); onFocus?.(e); }}
        onBlur={(e) => { setFocused(false); onBlur?.(e); }}
        style={{
          backgroundColor: t.colors.background, borderWidth: 1, borderColor: error ? t.colors.danger : focused ? t.colors.primary : t.colors.border, borderRadius: t.radius.md,
          paddingHorizontal: t.spacing.md, paddingVertical: t.spacing.md, fontSize: t.type.size.bodyLg, color: t.colors.text, ...font(),
          textAlign: rtl ? 'right' : 'left', minHeight: 48,
          // the gold border marks focus; drop the browser's own outline on web
          ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as object) : {}),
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
        paddingVertical: t.spacing.sm, paddingHorizontal: t.spacing.md, borderRadius: t.radius.md, borderWidth: 1, minHeight: 40, justifyContent: 'center',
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
    <View style={{ gap: t.spacing.sm, marginTop: t.spacing.xs }}>
      <Row style={{ justifyContent: 'space-between', alignItems: 'flex-end' }}><Heading title={title} />{action}</Row>
      {children}
    </View>
  );
}

/** A serif heading with the short gold rule under it. */
export function Heading({ title, size = 'title' }: { title: string; size?: 'title' | 'headline' }) {
  const t = useTheme();
  return (
    <View style={{ gap: 2, flexShrink: 1 }}>
      <Text variant={size}>{title}</Text>
      <View style={{ width: 32, height: 2, borderRadius: 1, backgroundColor: t.colors.primary, alignSelf: 'flex-start' }} />
    </View>
  );
}

/** A money amount or count in bold Cairo, which keeps digits crisp at large sizes. */
export function Figure({ value, size = 26, color, testID }: { value: string; size?: number; color?: string; testID?: string }) {
  const t = useTheme();
  const { rtl } = useI18n();
  return (
    <RNText testID={testID} style={{ ...font('bold'), fontSize: size, lineHeight: Math.round(size * 1.35), color: color ?? t.colors.text, textAlign: rtl ? 'right' : 'left', writingDirection: rtl ? 'rtl' : 'ltr' }}>
      {value}
    </RNText>
  );
}

/** Small gold label above a heading ("TODAY · BRANCH"). */
export function Eyebrow({ children, testID }: { children: ReactNode; testID?: string }) {
  const t = useTheme();
  return <Text testID={testID} variant="caption" color={t.colors.primary} style={font('bold')}>{children}</Text>;
}

/** Thin gold rule with scissors in the middle: separates a screen's parts the way a shop menu does. */
export function Ornament({ icon = 'cut' }: { icon?: 'cut' | 'star' | 'ellipse' }) {
  const t = useTheme();
  const line = <View style={{ flex: 1, height: 1, backgroundColor: t.colors.border }} />;
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing.md, paddingVertical: t.spacing.sm }}>
      {line}<Ionicons name={icon} size={16} color={t.colors.primary} />{line}
    </View>
  );
}

/**
 * The top of a main screen: a dark panel edged in gold with an eyebrow, a serif headline,
 * a line under it and optional content (actions, figures).
 */
export function Hero({ eyebrow, title, subtitle, children, testID }: { eyebrow?: string; title: string; subtitle?: string; children?: ReactNode; testID?: string }) {
  const t = useTheme();
  return (
    <View testID={testID} style={{ backgroundColor: palette.ink, borderRadius: t.radius.lg, borderWidth: 1, borderColor: t.colors.border, padding: t.spacing.xl, gap: t.spacing.sm, overflow: 'hidden' }}>
      <View style={{ position: 'absolute', top: 0, start: 0, end: 0, height: 2, backgroundColor: t.colors.primary, opacity: 0.8 }} />
      {eyebrow ? <Eyebrow>{eyebrow}</Eyebrow> : null}
      <Text variant="headline" numberOfLines={2}>{title}</Text>
      {subtitle ? <Text muted>{subtitle}</Text> : null}
      {children}
    </View>
  );
}

/** Numbered steps joined by a line, the current one in gold (booking and sign-up flows). */
export function Stepper({ steps, current }: { steps: string[]; current: number }) {
  const t = useTheme();
  const { lang } = useI18n();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
      {steps.map((label, i) => {
        const done = i < current;
        const on = i === current;
        return (
          <View key={label} style={{ flex: 1, alignItems: 'center', gap: 4 }} accessibilityState={{ selected: on }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', alignSelf: 'stretch' }}>
              <View style={{ flex: 1, height: 1, backgroundColor: i === 0 ? 'transparent' : done || on ? t.colors.primary : t.colors.border }} />
              <View style={{
                width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center', borderWidth: 1,
                borderColor: done || on ? t.colors.primary : t.colors.border, backgroundColor: on ? t.colors.primary : done ? t.colors.primarySoft : 'transparent',
              }}>
                {done ? <Ionicons name="checkmark" size={16} color={t.colors.primary} />
                  : <RNText style={{ ...font('bold'), color: on ? t.colors.primaryText : t.colors.textMuted }}>{formatNumber(i + 1, lang)}</RNText>}
              </View>
              <View style={{ flex: 1, height: 1, backgroundColor: i === steps.length - 1 ? 'transparent' : done ? t.colors.primary : t.colors.border }} />
            </View>
            <Text variant="caption" color={on ? t.colors.text : t.colors.textMuted} style={{ textAlign: 'center', ...(on ? font('bold') : {}) }} numberOfLines={1}>{label}</Text>
          </View>
        );
      })}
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

/**
 * Trial servers have no SMS gateway: the API hands back the code it would have texted
 * and the sign-in screens show it here (and fill it in).
 */
export function DemoCode({ code, label }: { code?: string | null; label: string }) {
  const t = useTheme();
  if (!code) return null;
  return (
    <View testID="demo-code" style={{ borderWidth: 1, borderColor: t.colors.primary, backgroundColor: t.colors.primarySoft, borderRadius: t.radius.md, padding: t.spacing.md, gap: 2 }}>
      <Text variant="caption" color={t.colors.primary} style={font('bold')}>{label}</Text>
      <Figure value={code} size={24} />
    </View>
  );
}
