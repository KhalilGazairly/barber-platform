/** Formatting for Egypt: EGP, Africa/Cairo, Arabic-Indic digits in Arabic. */
export type Lang = 'ar' | 'en';
export const TIMEZONE = 'Africa/Cairo';

const locale = (lang: Lang) => (lang === 'ar' ? 'ar-EG' : 'en-EG');

export function formatMoney(amount: string | number, lang: Lang): string {
  const n = typeof amount === 'string' ? Number(amount) : amount;
  return new Intl.NumberFormat(locale(lang), { style: 'currency', currency: 'EGP', minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(n);
}

export function formatTime(iso: string, lang: Lang): string {
  return new Intl.DateTimeFormat(locale(lang), { timeZone: TIMEZONE, hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
}

export function formatDate(iso: string, lang: Lang, opts: Intl.DateTimeFormatOptions = { weekday: 'long', day: 'numeric', month: 'long' }): string {
  return new Intl.DateTimeFormat(locale(lang), { timeZone: TIMEZONE, ...opts }).format(new Date(iso));
}

/** Local business date (YYYY-MM-DD) in Cairo, `offsetDays` from now. */
export function cairoDate(offsetDays = 0, from = new Date()): string {
  const d = new Date(from.getTime() + offsetDays * 86_400_000);
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  return parts; // en-CA yields YYYY-MM-DD
}

export function formatNumber(n: number, lang: Lang): string {
  return new Intl.NumberFormat(locale(lang)).format(n);
}

/** Normalises user-typed Egyptian mobile numbers (Arabic digits, 01x, +20) to E.164 for the API. */
export function toE164(input: string): string | null {
  const ascii = input.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))).replace(/[\s\-()]/g, '');
  let digits = ascii.startsWith('+') ? ascii.slice(1) : ascii.startsWith('00') ? ascii.slice(2) : ascii;
  if (!/^\d+$/.test(digits)) return null;
  if (digits.startsWith('0')) digits = `20${digits.slice(1)}`;
  if (!digits.startsWith('20')) digits = `20${digits}`;
  return /^201[0125]\d{8}$/.test(digits) ? `+${digits}` : null;
}

/** Cairo UTC offset in minutes at a given instant (Egypt observes summer time). */
export function cairoOffsetMinutes(at: Date): number {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: TIMEZONE, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(at).map((x) => [x.type, x.value]));
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return Math.round((asUtc - Math.floor(at.getTime() / 1000) * 1000) / 60_000);
}

/** [start, end) instants (ISO, UTC) of a Cairo business date YYYY-MM-DD. */
export function cairoDayRange(date: string): { from: string; to: string } {
  const startOf = (d: string) => {
    const guess = new Date(`${d}T00:00:00Z`);
    return new Date(guess.getTime() - cairoOffsetMinutes(new Date(guess.getTime() - 3 * 3_600_000)) * 60_000);
  };
  const next = new Date(`${date}T12:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return { from: startOf(date).toISOString(), to: startOf(next.toISOString().slice(0, 10)).toISOString() };
}
