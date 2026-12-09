/**
 * Pure scheduling functions (no I/O) — unit tested in engine.spec.ts.
 * Intervals are half-open [start, end) in epoch milliseconds.
 */
import { addDays, dayOfWeek, localDate, zonedMinutesToUtc } from '../../common/utils/time';

export interface Interval { start: number; end: number }
export interface Period { day_of_week: number; start_minute: number; end_minute: number }

export const overlaps = (a: Interval, b: Interval): boolean => a.start < b.end && b.start < a.end;

/** Converts weekly periods to concrete intervals for a business date. */
export function periodsForDate(periods: Period[], date: string, tz: string): Interval[] {
  const dow = dayOfWeek(date);
  return periods
    .filter((p) => p.day_of_week === dow)
    .map((p) => ({
      start: zonedMinutesToUtc(date, p.start_minute, tz).getTime(),
      end: zonedMinutesToUtc(date, p.end_minute, tz).getTime(),
    }))
    .sort((a, b) => a.start - b.start);
}

/** Business dates whose periods may contain an instant (overnight periods reach into the next day). */
export function candidateBusinessDates(instant: Date, tz: string): string[] {
  const d = localDate(instant, tz);
  return [d, addDays(d, -1)];
}

export function containedIn(intervals: Interval[], target: Interval): boolean {
  return intervals.some((i) => i.start <= target.start && target.end <= i.end);
}

export function intersect(a: Interval[], b: Interval[]): Interval[] {
  const out: Interval[] = [];
  for (const x of a) for (const y of b) {
    const s = Math.max(x.start, y.start);
    const e = Math.min(x.end, y.end);
    if (s < e) out.push({ start: s, end: e });
  }
  return out.sort((p, q) => p.start - q.start);
}

/** Is [start, end) inside working time (branch ∩ staff) for some business day? */
export function withinWorkingTime(branch: Period[], staff: Period[], target: Interval, tz: string): boolean {
  return candidateBusinessDates(new Date(target.start), tz).some((date) => {
    const working = intersect(periodsForDate(branch, date, tz), periodsForDate(staff, date, tz));
    return containedIn(working, target);
  });
}

export interface ServiceLine {
  service_id: string;
  duration_minutes: number;
  buffer_minutes: number;
}

export interface PlannedItem extends ServiceLine { sequence: number; start: number; end: number }
export interface Plan {
  items: PlannedItem[];
  start: number;
  /** end of the last service */
  end: number;
  /** end + trailing buffer: the range blocked for other bookings */
  blockedUntil: number;
  totalMinutes: number;
}

/**
 * Services run back-to-back on one barber; each service's buffer follows it
 * (BR-B-2). total = Σ durations + buffers between services; the last buffer
 * extends the blocked range but not the appointment end.
 */
export function planSequence(start: number, lines: ServiceLine[]): Plan {
  let cursor = start;
  const items: PlannedItem[] = [];
  lines.forEach((l, i) => {
    const s = cursor;
    const e = s + l.duration_minutes * 60_000;
    items.push({ ...l, sequence: i + 1, start: s, end: e });
    cursor = e + l.buffer_minutes * 60_000;
  });
  const last = items[items.length - 1];
  return { items, start, end: last.end, blockedUntil: cursor, totalMinutes: Math.round((last.end - start) / 60_000) };
}

export interface StaffAvailabilityInput {
  staff_id: string;
  periods: Period[];
  busy: Interval[];
}

export interface SlotQuery {
  date: string;
  tz: string;
  branchPeriods: Period[];
  staff: StaffAvailabilityInput[];
  lines: ServiceLine[];
  slotIntervalMinutes: number;
  earliestStart: number;
  latestStart: number;
}

export interface Slot { starts_at: string; ends_at: string; staff_ids: string[] }

/** Free start times for the business date, grouped across barbers. */
export function computeSlots(q: SlotQuery): Slot[] {
  const branch = periodsForDate(q.branchPeriods, q.date, q.tz);
  const step = q.slotIntervalMinutes * 60_000;
  const dayStart = zonedMinutesToUtc(q.date, 0, q.tz).getTime();
  const byStart = new Map<number, { end: number; staff: string[] }>();

  for (const st of q.staff) {
    const working = intersect(branch, periodsForDate(st.periods, q.date, q.tz));
    for (const w of working) {
      // align to the slot grid measured from local midnight
      let t = dayStart + Math.ceil((w.start - dayStart) / step) * step;
      for (; t < w.end; t += step) {
        if (t < q.earliestStart || t > q.latestStart) continue;
        const plan = planSequence(t, q.lines);
        if (plan.end > w.end) break;
        const blocked = { start: t, end: plan.blockedUntil };
        if (st.busy.some((b) => overlaps(b, blocked))) continue;
        const entry = byStart.get(t) ?? { end: plan.end, staff: [] };
        entry.staff.push(st.staff_id);
        byStart.set(t, entry);
      }
    }
  }
  return [...byStart.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([s, v]) => ({ starts_at: new Date(s).toISOString(), ends_at: new Date(v.end).toISOString(), staff_ids: v.staff }));
}
