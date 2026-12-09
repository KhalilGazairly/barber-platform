import { z } from 'zod';
import { isoDate, isoDateTime, nonEmpty, phone, workingPeriods } from './common';

export const createStaffSchema = z.object({
  display_name: nonEmpty(120),
  branch_id: z.uuid(),
  phone: phone.optional(),
  title: z.string().max(80).optional(),
  bio: z.string().max(1000).optional(),
  photo_url: z.url().max(500).optional(),
  is_bookable: z.boolean().default(true),
  hired_on: isoDate.optional(),
  /** Link to a salon member account (role BARBER etc.) so the barber can log in. */
  user_id: z.uuid().optional(),
  service_ids: z.array(z.uuid()).max(100).optional(),
  working_hours: workingPeriods.optional(),
});
export type CreateStaffInput = z.infer<typeof createStaffSchema>;

export const updateStaffSchema = z
  .object({
    display_name: nonEmpty(120),
    phone: phone.nullable(),
    title: z.string().max(80).nullable(),
    bio: z.string().max(1000).nullable(),
    photo_url: z.url().max(500).nullable(),
    is_bookable: z.boolean(),
    status: z.enum(['active', 'inactive', 'terminated']),
    user_id: z.uuid().nullable(),
  })
  .partial();
export type UpdateStaffInput = z.infer<typeof updateStaffSchema>;

export const transferStaffSchema = z.object({
  branch_id: z.uuid(),
  reason: z.string().max(300).optional(),
  working_hours: workingPeriods.optional(),
});
export type TransferStaffInput = z.infer<typeof transferStaffSchema>;

export const setWorkingHoursSchema = z.object({ working_hours: workingPeriods });
export type SetWorkingHoursInput = z.infer<typeof setWorkingHoursSchema>;

export const createTimeOffSchema = z
  .object({
    type: z.enum(['vacation', 'sick', 'personal', 'other']).default('other'),
    starts_at: isoDateTime,
    ends_at: isoDateTime,
    reason: z.string().max(300).optional(),
  })
  .refine((v) => new Date(v.ends_at) > new Date(v.starts_at), { message: 'ends_at must be after starts_at', path: ['ends_at'] });
export type CreateTimeOffInput = z.infer<typeof createTimeOffSchema>;

export const setStaffServicesSchema = z.object({
  services: z.array(z.object({ service_id: z.uuid(), custom_duration_minutes: z.number().int().min(5).max(600).optional() })).max(200),
});
export type SetStaffServicesInput = z.infer<typeof setStaffServicesSchema>;

/** Give a barber their own login (role BARBER, limited to the barber's branch) or link an existing member. */
export const staffAccountSchema = z.object({
  phone,
  /** Initial password for a new account; omitted, the API generates one and returns it once. */
  temporary_password: z.string().min(8).max(128).optional(),
});
export type StaffAccountInput = z.infer<typeof staffAccountSchema>;

export const scheduleQuery = z.object({ from: isoDate, to: isoDate });
export type ScheduleQuery = z.infer<typeof scheduleQuery>;

export const staffListQuery = z.object({
  branch_id: z.uuid().optional(),
  status: z.enum(['active', 'inactive', 'terminated']).optional(),
  service_id: z.uuid().optional(),
});
export type StaffListQuery = z.infer<typeof staffListQuery>;
