import { cairoDate, cairoDayRange, formatMoney, toE164 } from './format';

describe('format', () => {
  it('normalises Egyptian mobile numbers', () => {
    expect(toE164('01012345678')).toBe('+201012345678');
    expect(toE164('٠١٠١٢٣٤٥٦٧٨')).toBe('+201012345678');
    expect(toE164('+20 101 234 5678')).toBe('+201012345678');
    expect(toE164('00201512345678')).toBe('+201512345678');
    expect(toE164('0131234567')).toBeNull();
    expect(toE164('abc')).toBeNull();
  });
  it('formats EGP in both languages', () => {
    expect(formatMoney('150', 'en')).toMatch(/EGP\s?150|150/);
    expect(formatMoney(150, 'ar')).toMatch(/١٥٠/);
  });
  it('computes Cairo business dates', () => {
    // 2026-12-09 23:30 UTC is already 10 Dec in Cairo (UTC+2)
    expect(cairoDate(0, new Date('2026-12-09T23:30:00Z'))).toBe('2026-12-10');
    expect(cairoDate(1, new Date('2026-12-09T10:00:00Z'))).toBe('2026-12-10');
  });
  it('computes Cairo day ranges across summer time', () => {
    expect(cairoDayRange('2026-12-09')).toEqual({ from: '2026-12-08T22:00:00.000Z', to: '2026-12-09T22:00:00.000Z' });
    expect(cairoDayRange('2026-07-15')).toEqual({ from: '2026-07-14T21:00:00.000Z', to: '2026-07-15T21:00:00.000Z' });
  });
});
