import { computeSlots, planSequence, withinWorkingTime } from './engine';

const TZ = 'Africa/Cairo';
const all = (s: number, e: number) => Array.from({ length: 7 }, (_, d) => ({ day_of_week: d, start_minute: s, end_minute: e }));
const t = (iso: string) => new Date(iso).getTime();

describe('scheduling engine', () => {
  it('plans sequential services with buffers', () => {
    const p = planSequence(t('2026-12-10T10:00:00Z'), [
      { service_id: 'a', duration_minutes: 30, buffer_minutes: 5 },
      { service_id: 'b', duration_minutes: 20, buffer_minutes: 10 },
    ]);
    expect(p.items[1].start).toBe(t('2026-12-10T10:35:00Z'));
    expect(p.end).toBe(t('2026-12-10T10:55:00Z'));
    expect(p.blockedUntil).toBe(t('2026-12-10T11:05:00Z'));
    expect(p.totalMinutes).toBe(55);
  });

  it('checks branch ∩ barber working time, including overnight periods', () => {
    const branch = all(14 * 60, 26 * 60); // 14:00 – 02:00
    const staff = all(18 * 60, 25 * 60); // 18:00 – 01:00
    // 2026-12-10 is winter: Cairo = UTC+2. 00:30 local on Dec 11 = 22:30Z Dec 10
    expect(withinWorkingTime(branch, staff, { start: t('2026-12-10T22:30:00Z'), end: t('2026-12-10T23:00:00Z') }, TZ)).toBe(true);
    // 01:30 local is past the barber's end
    expect(withinWorkingTime(branch, staff, { start: t('2026-12-10T23:30:00Z'), end: t('2026-12-11T00:00:00Z') }, TZ)).toBe(false);
    // 15:00 local: branch open but barber not yet
    expect(withinWorkingTime(branch, staff, { start: t('2026-12-10T13:00:00Z'), end: t('2026-12-10T13:30:00Z') }, TZ)).toBe(false);
  });

  it('computes slots, excluding busy time and respecting the slot grid', () => {
    const slots = computeSlots({
      date: '2026-12-10', tz: TZ,
      branchPeriods: all(10 * 60, 12 * 60),
      staff: [
        { staff_id: 's1', periods: all(10 * 60, 12 * 60), busy: [{ start: t('2026-12-10T08:30:00Z'), end: t('2026-12-10T09:00:00Z') }] },
        { staff_id: 's2', periods: all(11 * 60, 12 * 60), busy: [] },
      ],
      lines: [{ service_id: 'x', duration_minutes: 30, buffer_minutes: 0 }],
      slotIntervalMinutes: 30,
      earliestStart: 0,
      latestStart: Number.MAX_SAFE_INTEGER,
    });
    // local 10:00 (08:00Z) s1; 10:30 busy for s1; 11:00 s1+s2; 11:30 s1+s2
    expect(slots.map((s) => [s.starts_at.slice(11, 16), s.staff_ids.sort().join(',')])).toEqual([
      ['08:00', 's1'],
      ['09:00', 's1,s2'],
      ['09:30', 's1,s2'],
    ]);
  });

  it('respects booking notice (earliest start)', () => {
    const slots = computeSlots({
      date: '2026-12-10', tz: TZ, branchPeriods: all(600, 720),
      staff: [{ staff_id: 's1', periods: all(600, 720), busy: [] }],
      lines: [{ service_id: 'x', duration_minutes: 30, buffer_minutes: 0 }],
      slotIntervalMinutes: 30, earliestStart: t('2026-12-10T09:10:00Z'), latestStart: Number.MAX_SAFE_INTEGER,
    });
    expect(slots.map((s) => s.starts_at.slice(11, 16))).toEqual(['09:30']);
  });
});
