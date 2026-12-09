import { z } from 'zod';
import { isoDate, money } from './common';

export const createCommissionRuleSchema = z
  .object({
    staff_id: z.uuid().optional(),
    service_id: z.uuid().optional(),
    calculation_type: z.enum(['percentage', 'fixed']),
    calculation_basis: z.enum(['before_discount', 'after_discount']).default('after_discount'),
    value: money,
    effective_from: isoDate,
    effective_to: isoDate.optional(),
  })
  .refine((v) => v.calculation_type !== 'percentage' || Number(v.value) <= 100, { message: 'Percentage must be ≤ 100', path: ['value'] })
  .refine((v) => !v.effective_to || v.effective_to >= v.effective_from, { message: 'effective_to before effective_from', path: ['effective_to'] });
export type CreateCommissionRuleInput = z.infer<typeof createCommissionRuleSchema>;

export const endCommissionRuleSchema = z.object({ effective_to: isoDate.optional(), is_active: z.boolean().optional() });
export type EndCommissionRuleInput = z.infer<typeof endCommissionRuleSchema>;

export const commissionQuery = z.object({ from: isoDate, to: isoDate });
export type CommissionQuery = z.infer<typeof commissionQuery>;

export const createPayoutSchema = z.object({
  staff_id: z.uuid(),
  period_start: isoDate,
  period_end: isoDate,
  method: z.enum(['cash', 'card', 'mobile_wallet', 'bank_transfer']).default('cash'),
  reference: z.string().max(120).optional(),
  notes: z.string().max(500).optional(),
  idempotency_key: z.string().min(8).max(100).optional(),
});
export type CreatePayoutInput = z.infer<typeof createPayoutSchema>;
