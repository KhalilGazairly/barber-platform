import { z } from 'zod';
import { isoDateTime, money, nonEmpty } from './common';

export const loyaltyProgramSchema = z.object({
  is_active: z.boolean(),
  earn_type: z.enum(['per_visit', 'per_amount', 'stamps']),
  points_per_visit: z.number().int().min(0).max(10_000).default(0),
  points_per_amount_unit: z.number().int().min(0).max(10_000).default(1),
  amount_unit: money.default('10'),
  stamps_required: z.number().int().min(1).max(100).optional(),
  min_invoice_amount: money.default('0'),
  points_expiry_days: z.number().int().min(1).max(3650).optional(),
});
export type LoyaltyProgramInput = z.infer<typeof loyaltyProgramSchema>;

export const createRewardSchema = z
  .object({
    name_ar: nonEmpty(120),
    name_en: z.string().max(120).optional(),
    description: z.string().max(500).optional(),
    reward_type: z.enum(['free_service', 'discount_amount', 'discount_percent']),
    points_cost: z.number().int().min(1).max(1_000_000),
    service_id: z.uuid().optional(),
    discount_value: money.optional(),
    valid_days: z.number().int().min(1).max(365).default(30),
  })
  .refine((v) => (v.reward_type === 'free_service') === !!v.service_id, { message: 'free_service rewards need service_id (and only they)' })
  .refine((v) => v.reward_type === 'free_service' || (v.discount_value !== undefined && Number(v.discount_value) > 0), { message: 'discount_value required' })
  .refine((v) => v.reward_type !== 'discount_percent' || Number(v.discount_value) <= 100, { message: 'percent ≤ 100' });
export type CreateRewardInput = z.infer<typeof createRewardSchema>;

export const redeemSchema = z.object({
  customer_id: z.uuid(),
  reward_id: z.uuid(),
  idempotency_key: z.string().min(8).max(100).optional(),
});
export type RedeemInput = z.infer<typeof redeemSchema>;

export const customerRedeemSchema = redeemSchema.omit({ customer_id: true });
export type CustomerRedeemInput = z.infer<typeof customerRedeemSchema>;

export const loyaltyAdjustSchema = z.object({
  customer_id: z.uuid(),
  points: z.number().int().refine((n) => n !== 0, 'must not be zero'),
  reason: nonEmpty(300),
});
export type LoyaltyAdjustInput = z.infer<typeof loyaltyAdjustSchema>;

export const createMembershipPlanSchema = z.object({
  name_ar: nonEmpty(120),
  name_en: z.string().max(120).optional(),
  description: z.string().max(500).optional(),
  price: money,
  billing_type: z.enum(['one_time', 'monthly']).default('one_time'),
  duration_days: z.number().int().min(1).max(3650),
  items: z.array(z.object({ service_id: z.uuid(), quantity: z.number().int().min(1).max(1000).nullable() })).min(1).max(50),
});
export type CreateMembershipPlanInput = z.infer<typeof createMembershipPlanSchema>;

export const sellMembershipSchema = z.object({
  plan_id: z.uuid(),
  branch_id: z.uuid(),
  starts_at: isoDateTime.optional(),
});
export type SellMembershipInput = z.infer<typeof sellMembershipSchema>;

export const useMembershipSchema = z.object({
  service_id: z.uuid(),
  appointment_id: z.uuid().optional(),
  quantity: z.number().int().min(1).max(10).default(1),
  idempotency_key: z.string().min(8).max(100).optional(),
});
export type UseMembershipInput = z.infer<typeof useMembershipSchema>;
