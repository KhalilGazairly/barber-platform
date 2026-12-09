import { z } from 'zod';
import { language, nonEmpty, phone, workingPeriods } from './common';

export const updateSalonSchema = z
  .object({
    name: nonEmpty(120),
    legal_name: z.string().max(200).nullable(),
    phone: phone.nullable(),
    email: z.email().nullable(),
    description: z.string().max(1000).nullable(),
    logo_url: z.url().max(500).nullable(),
    default_language: language,
    is_listed: z.boolean(),
  })
  .partial();
export type UpdateSalonInput = z.infer<typeof updateSalonSchema>;

export const updateSalonSettingsSchema = z
  .object({
    booking_slot_interval_minutes: z.union([z.literal(5), z.literal(10), z.literal(15), z.literal(20), z.literal(30), z.literal(60)]),
    min_booking_notice_minutes: z.number().int().min(0).max(10080),
    max_booking_advance_days: z.number().int().min(1).max(365),
    default_buffer_minutes: z.number().int().min(0).max(120),
    cancellation_notice_minutes: z.number().int().min(0).max(10080),
    auto_confirm_bookings: z.boolean(),
    allow_online_booking: z.boolean(),
    queue_assignment_mode: z.enum(['customer_choice', 'automatic', 'both']),
    queue_turn_approaching_threshold: z.number().int().min(1).max(20),
    tax_enabled: z.boolean(),
    tax_rate: z.number().min(0).max(100),
    prices_include_tax: z.boolean(),
    receipt_footer: z.string().max(500).nullable(),
  })
  .partial();
export type UpdateSalonSettingsInput = z.infer<typeof updateSalonSettingsSchema>;

export const createBranchSchema = z.object({
  name: nonEmpty(120),
  phone: phone.optional(),
  address_line: z.string().max(300).optional(),
  city: z.string().max(100).optional(),
  governorate: z.string().max(100).optional(),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
  working_hours: workingPeriods.optional(),
});
export type CreateBranchInput = z.infer<typeof createBranchSchema>;

export const updateBranchSchema = createBranchSchema
  .omit({ working_hours: true })
  .partial()
  .extend({ is_active: z.boolean().optional(), working_hours: workingPeriods.optional() });
export type UpdateBranchInput = z.infer<typeof updateBranchSchema>;

export const inviteMemberSchema = z.object({
  phone,
  full_name: nonEmpty(120),
  role: z.enum(['MANAGER', 'RECEPTIONIST', 'BARBER']),
  branch_id: z.uuid().optional(),
  /** Initial password; the member should change it on first login. */
  temporary_password: z.string().min(8).max(128).optional(),
});
export type InviteMemberInput = z.infer<typeof inviteMemberSchema>;

export const updateMemberSchema = z
  .object({
    role: z.enum(['MANAGER', 'RECEPTIONIST', 'BARBER']),
    is_active: z.boolean(),
    branch_id: z.uuid().nullable(),
  })
  .partial();
export type UpdateMemberInput = z.infer<typeof updateMemberSchema>;

export const createSalonSchema = z.object({
  salon: z.object({
    name: nonEmpty(120),
    slug: z.string().trim().toLowerCase().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/).min(3).max(60).optional(),
    phone: phone.optional(),
    description: z.string().max(1000).optional(),
  }),
  branch: z.object({
    name: nonEmpty(120),
    address_line: z.string().max(300).optional(),
    city: z.string().max(100).optional(),
    governorate: z.string().max(100).optional(),
    phone: phone.optional(),
  }),
});
export type CreateSalonInput = z.infer<typeof createSalonSchema>;
