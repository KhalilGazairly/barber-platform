import { addDays, dayOfWeek, localDate, tzOffsetMinutes, zonedMinutesToUtc } from './time';

const TZ = 'Africa/Cairo';

describe('time utils (Africa/Cairo)', () => {
  it('uses +02:00 in winter', () => {
    expect(tzOffsetMinutes(new Date('2026-01-15T10:00:00Z'), TZ)).toBe(120);
    expect(zonedMinutesToUtc('2026-01-15', 10 * 60, TZ).toISOString()).toBe('2026-01-15T08:00:00.000Z');
  });
  it('uses +03:00 in summer (DST)', () => {
    expect(tzOffsetMinutes(new Date('2026-07-15T10:00:00Z'), TZ)).toBe(180);
    expect(zonedMinutesToUtc('2026-07-15', 10 * 60, TZ).toISOString()).toBe('2026-07-15T07:00:00.000Z');
  });
  it('supports periods crossing midnight', () => {
    expect(zonedMinutesToUtc('2026-01-15', 25 * 60, TZ).toISOString()).toBe('2026-01-15T23:00:00.000Z');
  });
  it('computes local date and weekday', () => {
    expect(localDate(new Date('2026-01-15T23:30:00Z'), TZ)).toBe('2026-01-16');
    expect(dayOfWeek('2026-12-11')).toBe(5); // Friday
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });
});
