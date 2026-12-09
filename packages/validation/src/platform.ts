import { z } from 'zod';
import { isoDateTime, nonEmpty, positiveMoney } from './common';

export const changeSubscriptionSchema = z.object({ plan_code: z.string().min(1).max(50) });
export type ChangeSubscriptionInput = z.infer<typeof changeSubscriptionSchema>;

export const cancelSubscriptionSchema = z.object({
  at_period_end: z.boolean().default(true),
  reason: z.string().max(500).optional(),
});
export type CancelSubscriptionInput = z.infer<typeof cancelSubscriptionSchema>;

export const upsertPlanSchema = z.object({
  code: z.string().regex(/^[a-z0-9_]{2,50}$/),
  name_ar: nonEmpty(100),
  name_en: nonEmpty(100),
  description: z.string().max(500).optional(),
  price_monthly: z.union([z.number(), z.string()]).transform(String),
  max_branches: z.number().int().min(1),
  max_staff: z.number().int().min(1),
  trial_days: z.number().int().min(0).max(90).default(14),
  is_active: z.boolean().default(true),
  features: z.record(z.string(), z.boolean()).default({}),
});
export type UpsertPlanInput = z.infer<typeof upsertPlanSchema>;

export const recordPlatformPaymentSchema = z.object({
  salon_id: z.uuid(),
  amount: positiveMoney,
  method: z.enum(['cash', 'card', 'mobile_wallet', 'bank_transfer']),
  reference: z.string().max(200).optional(),
  months: z.number().int().min(1).max(24).default(1),
  notes: z.string().max(500).optional(),
});
export type RecordPlatformPaymentInput = z.infer<typeof recordPlatformPaymentSchema>;

export const updateSalonStatusSchema = z.object({
  status: z.enum(['active', 'suspended', 'closed']),
  reason: z.string().max(500).optional(),
});
export type UpdateSalonStatusInput = z.infer<typeof updateSalonStatusSchema>;

export const platformListQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  page_size: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().max(100).optional(),
  status: z.string().max(30).optional(),
  from: isoDateTime.optional(),
  to: isoDateTime.optional(),
});
export type PlatformListQuery = z.infer<typeof platformListQuery>;
