/**
 * Timezone helpers (no external deps). Egypt observes DST again since 2023, so
 * offsets must always be computed per instant, never hard-coded as +02:00.
 */
const dtfCache = new Map<string, Intl.DateTimeFormat>();
function dtf(tz: string): Intl.DateTimeFormat {
  let f = dtfCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short',
    });
    dtfCache.set(tz, f);
  }
  return f;
}

const WEEKDAYS: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export interface ZonedParts { year: number; month: number; day: number; hour: number; minute: number; second: number; weekday: number }

export function zonedParts(instant: Date, tz: string): ZonedParts {
  const parts = Object.fromEntries(dtf(tz).formatToParts(instant).map((p) => [p.type, p.value]));
  return {
    year: +parts.year, month: +parts.month, day: +parts.day,
    hour: +parts.hour, minute: +parts.minute, second: +parts.second,
    weekday: WEEKDAYS[parts.weekday],
  };
}

/** Offset of tz from UTC at the instant, in minutes (Cairo: +120 or +180). */
export function tzOffsetMinutes(instant: Date, tz: string): number {
  const p = zonedParts(instant, tz);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return Math.round((asUtc - Math.floor(instant.getTime() / 1000) * 1000) / 60_000);
}

/** Local business date (YYYY-MM-DD) of an instant. */
export function localDate(instant: Date, tz: string): string {
  const p = zonedParts(instant, tz);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

/** Day of week (0=Sunday) of a YYYY-MM-DD date. */
export function dayOfWeek(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return t.toISOString().slice(0, 10);
}

/**
 * UTC instant for "local date + minutes after local midnight" in tz.
 * minutes may exceed 1440 (periods crossing midnight).
 */
export function zonedMinutesToUtc(date: string, minutes: number, tz: string): Date {
  const [y, m, d] = date.split('-').map(Number);
  const naive = Date.UTC(y, m - 1, d, 0, minutes);
  // two-pass to settle on the correct offset around DST transitions
  let guess = naive - tzOffsetMinutes(new Date(naive), tz) * 60_000;
  guess = naive - tzOffsetMinutes(new Date(guess), tz) * 60_000;
  return new Date(guess);
}

/** Minutes since local midnight of `date` for an instant (can be ≥ 1440 or < 0). */
export function minutesSinceLocalMidnight(instant: Date, date: string, tz: string): number {
  return Math.round((instant.getTime() - zonedMinutesToUtc(date, 0, tz).getTime()) / 60_000);
}

export const addMinutes = (d: Date, minutes: number): Date => new Date(d.getTime() + minutes * 60_000);
