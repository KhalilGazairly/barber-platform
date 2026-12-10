import { cairoDate } from '@barber/mobile-core';

export type PeriodKey = 'today' | 'yesterday' | 'last_7' | 'this_month' | 'last_month';
export interface Period { from: string; to: string }

const ymd = (d: Date) => d.toISOString().slice(0, 10);

/** Business-date ranges in Cairo, inclusive. */
export function period(key: PeriodKey, now = new Date()): Period {
  const today = cairoDate(0, now);
  const [y, m] = today.split('-').map(Number);
  if (key === 'today') return { from: today, to: today };
  if (key === 'yesterday') { const d = cairoDate(-1, now); return { from: d, to: d }; }
  if (key === 'last_7') return { from: cairoDate(-6, now), to: today };
  if (key === 'this_month') return { from: ymd(new Date(Date.UTC(y, m - 1, 1))), to: today };
  return { from: ymd(new Date(Date.UTC(y, m - 2, 1))), to: ymd(new Date(Date.UTC(y, m - 1, 0))) };
}
