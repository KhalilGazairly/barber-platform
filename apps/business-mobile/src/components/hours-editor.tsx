import { Pressable, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Card, Row, Text, useI18n, useTheme } from '@barber/mobile-core';
import type { WorkingPeriod } from '@barber/api-client';

export type DayPeriods = Record<number, { start: number; end: number }[]>;

/** Egyptian week order: Saturday first. */
export const WEEK = [6, 0, 1, 2, 3, 4, 5];
const STEP = 30;
const MAX_END = 2880; // the API allows a shift to run past midnight

export function toDays(periods: WorkingPeriod[]): DayPeriods {
  const d: DayPeriods = {};
  for (const p of periods) (d[p.day_of_week] ??= []).push({ start: p.start_minute, end: p.end_minute });
  return d;
}
export function fromDays(d: DayPeriods): WorkingPeriod[] {
  return WEEK.flatMap((day) => (d[day] ?? []).map((p) => ({ day_of_week: day, start_minute: p.start, end_minute: p.end })));
}
export function daysValid(d: DayPeriods): boolean {
  return Object.values(d).every((ps) => ps.every((p) => p.end > p.start) && ps.every((p, i) => i === 0 || p.start >= ps[i - 1].end));
}

export function clock(m: number, lang: 'ar' | 'en'): string {
  return new Intl.DateTimeFormat(lang === 'ar' ? 'ar-EG' : 'en-GB', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'UTC' })
    .format(new Date(Date.UTC(2000, 0, 1, 0, m % 1440)));
}

function TimeStepper({ value, min, max, onChange, label, testID }: { value: number; min: number; max: number; onChange: (v: number) => void; label: string; testID?: string }) {
  const t = useTheme();
  const { lang, t: tr } = useI18n();
  const btn = (dir: -1 | 1) => {
    const next = value + dir * STEP;
    const off = next < min || next > max;
    return (
      <Pressable
        accessibilityRole="button" accessibilityLabel={`${label} ${dir < 0 ? '−' : '+'}`} disabled={off} onPress={() => onChange(next)}
        testID={testID ? `${testID}-${dir < 0 ? 'dec' : 'inc'}` : undefined} hitSlop={6}
        style={{ width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: t.colors.surfaceAlt, opacity: off ? 0.35 : 1 }}
      >
        <Ionicons name={dir < 0 ? 'remove' : 'add'} size={18} color={t.colors.text} />
      </Pressable>
    );
  };
  return (
    <View style={{ alignItems: 'center', gap: 2 }}>
      <Text variant="caption" muted>{label}</Text>
      <Row style={{ gap: 6 }}>
        {btn(-1)}
        <View style={{ minWidth: 74, alignItems: 'center' }}>
          <Text bold testID={testID}>{clock(value, lang)}</Text>
          {value >= 1440 ? <Text variant="caption" muted>{tr('hours.nextDay')}</Text> : null}
        </View>
        {btn(1)}
      </Row>
    </View>
  );
}

/** One row per weekday: open/closed, then one or more periods with half-hour steppers. */
export function HoursEditor({ value, onChange, testIDPrefix = 'hours' }: { value: DayPeriods; onChange: (v: DayPeriods) => void; testIDPrefix?: string }) {
  const t = useTheme();
  const { t: tr } = useI18n();
  const set = (day: number, ps: { start: number; end: number }[]) => onChange({ ...value, [day]: ps });
  const template = WEEK.map((d) => value[d]).find((ps) => ps && ps.length);
  return (
    <View style={{ gap: t.spacing.sm }}>
      {WEEK.map((day) => {
        const ps = value[day] ?? [];
        const open = ps.length > 0;
        return (
          <Card key={day} style={{ paddingVertical: t.spacing.md }}>
            <Row style={{ justifyContent: 'space-between' }}>
              <Text bold>{tr(`day.${day}`)}</Text>
              <Pressable
                accessibilityRole="switch" accessibilityState={{ checked: open }} testID={`${testIDPrefix}-toggle-${day}`}
                onPress={() => set(day, open ? [] : (template ?? [{ start: 600, end: 1320 }]).map((p) => ({ ...p })))}
                style={{ paddingHorizontal: 12, paddingVertical: 4, borderRadius: 999, backgroundColor: open ? t.colors.primary : t.colors.surfaceAlt }}
              >
                <Text variant="caption" bold color={open ? t.colors.primaryText : t.colors.textMuted}>{open ? tr('hours.open') : tr('hours.closed')}</Text>
              </Pressable>
            </Row>
            {ps.map((p, i) => (
              <Row key={i} style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
                <TimeStepper label={tr('hours.from')} value={p.start} min={i === 0 ? 0 : ps[i - 1].end} max={Math.min(1439, p.end - STEP)}
                  onChange={(v) => set(day, ps.map((x, j) => (j === i ? { ...x, start: v } : x)))} testID={`${testIDPrefix}-${day}-${i}-start`} />
                <TimeStepper label={tr('hours.to')} value={p.end} min={p.start + STEP} max={i < ps.length - 1 ? ps[i + 1].start : MAX_END}
                  onChange={(v) => set(day, ps.map((x, j) => (j === i ? { ...x, end: v } : x)))} testID={`${testIDPrefix}-${day}-${i}-end`} />
                {ps.length > 1 ? (
                  <Pressable accessibilityRole="button" accessibilityLabel="remove" onPress={() => set(day, ps.filter((_, j) => j !== i))} hitSlop={8}>
                    <Ionicons name="close-circle-outline" size={22} color={t.colors.textMuted} />
                  </Pressable>
                ) : null}
              </Row>
            ))}
            {open && ps[ps.length - 1].end + 2 * STEP <= Math.min(MAX_END, 1439 + STEP) ? (
              <Pressable accessibilityRole="button" onPress={() => { const last = ps[ps.length - 1]; set(day, [...ps, { start: last.end + STEP, end: Math.min(last.end + 4 * STEP, MAX_END) }]); }}>
                <Text variant="caption" color={t.colors.primary}>+ {tr('hours.addPeriod')}</Text>
              </Pressable>
            ) : null}
          </Card>
        );
      })}
    </View>
  );
}
