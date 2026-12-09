import { z } from 'zod';
import { normalizePhone } from './phone';

export const uuid = z.uuid();
export const isoDateTime = z.iso.datetime({ offset: true });
export const isoDate = z.iso.date();

/** Phone input, normalized to E.164 (Egypt default). */
export const phone = z
  .string()
  .min(6)
  .max(32)
  .transform((v, ctx) => {
    const n = normalizePhone(v);
    if (!n) {
      ctx.addIssue({ code: 'custom', message: 'Invalid phone number' });
      return z.NEVER;
    }
    return n;
  });

/** Money as decimal string with at most 2 fraction digits (never floats on the server). */
export const money = z
  .union([z.number(), z.string()])
  .transform((v, ctx) => {
    const s = typeof v === 'number' ? v.toString() : v.trim();
    if (!/^\d{1,10}(\.\d{1,2})?$/.test(s)) {
      ctx.addIssue({ code: 'custom', message: 'Invalid amount (max 2 decimals, non-negative)' });
      return z.NEVER;
    }
    return s;
  });

export const positiveMoney = money.refine((v) => Number(v) > 0, 'Amount must be greater than zero');

export const percentage = money.refine((v) => Number(v) <= 100, 'Percentage must be ≤ 100');

export const nonEmpty = (max = 200) => z.string().trim().min(1).max(max);

export const language = z.enum(['ar', 'en']);

export const pagination = z.object({
  page: z.coerce.number().int().min(1).default(1),
  page_size: z.coerce.number().int().min(1).max(100).default(20),
});
export type Pagination = z.infer<typeof pagination>;

export const sortOrder = z.enum(['asc', 'desc']).default('desc');

/** Minutes from local midnight; end may cross midnight (≤ 2880). */
export const workingPeriod = z
  .object({
    day_of_week: z.number().int().min(0).max(6),
    start_minute: z.number().int().min(0).max(1439),
    end_minute: z.number().int().min(1).max(2880),
  })
  .refine((p) => p.end_minute > p.start_minute, { message: 'end_minute must be after start_minute' });
export type WorkingPeriod = z.infer<typeof workingPeriod>;

export const workingPeriods = z
  .array(workingPeriod)
  .max(28)
  .superRefine((periods, ctx) => {
    for (let i = 0; i < periods.length; i++) {
      for (let j = i + 1; j < periods.length; j++) {
        const a = periods[i];
        const b = periods[j];
        if (a.day_of_week === b.day_of_week && a.start_minute < b.end_minute && b.start_minute < a.end_minute) {
          ctx.addIssue({ code: 'custom', message: `Periods ${i} and ${j} overlap`, path: [j] });
        }
      }
    }
  });

export const password = z.string().min(8).max(128);
export const otpCode = z.string().regex(/^\d{6}$/, 'OTP must be 6 digits');
export const slug = z.string().trim().toLowerCase().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/).min(3).max(60);
