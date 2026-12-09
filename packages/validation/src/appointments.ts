import { z } from 'zod';
import { isoDate, isoDateTime } from './common';

export const availabilityQuery = z.object({
  branch_id: z.uuid(),
  date: isoDate,
  service_ids: z
    .union([z.string(), z.array(z.string())])
    .transform((v) => (Array.isArray(v) ? v : v.split(',')).map((s) => s.trim()).filter(Boolean))
    .pipe(z.array(z.uuid()).min(1).max(10)),
  staff_id: z.uuid().optional(),
});
export type AvailabilityQuery = z.infer<typeof availabilityQuery>;

const bookingBase = {
  branch_id: z.uuid(),
  /** Omit for "any available barber". */
  staff_id: z.uuid().optional(),
  service_ids: z.array(z.uuid()).min(1).max(10),
  starts_at: isoDateTime,
  customer_note: z.string().max(500).optional(),
};

export const createAppointmentSchema = z.object({
  ...bookingBase,
  customer_id: z.uuid(),
  source: z.enum(['business_app', 'walk_in']).default('business_app'),
  internal_note: z.string().max(1000).optional(),
});
export type CreateAppointmentInput = z.infer<typeof createAppointmentSchema>;

export const customerBookingSchema = z.object(bookingBase);
export type CustomerBookingInput = z.infer<typeof customerBookingSchema>;

export const rescheduleAppointmentSchema = z
  .object({
    starts_at: isoDateTime.optional(),
    staff_id: z.uuid().optional(),
    internal_note: z.string().max(1000).nullable().optional(),
    customer_note: z.string().max(500).nullable().optional(),
    reason: z.string().max(300).optional(),
  });
export type RescheduleAppointmentInput = z.infer<typeof rescheduleAppointmentSchema>;

export const appointmentActionSchema = z.object({ reason: z.string().max(300).optional() });
export type AppointmentActionInput = z.infer<typeof appointmentActionSchema>;

export const appointmentListQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  page_size: z.coerce.number().int().min(1).max(200).default(50),
  from: isoDateTime.optional(),
  to: isoDateTime.optional(),
  branch_id: z.uuid().optional(),
  staff_id: z.uuid().optional(),
  customer_id: z.uuid().optional(),
  status: z
    .union([z.string(), z.array(z.string())])
    .transform((v) => (Array.isArray(v) ? v : v.split(',')).filter(Boolean))
    .pipe(z.array(z.enum(['pending', 'confirmed', 'checked_in', 'in_progress', 'completed', 'cancelled', 'no_show'])))
    .optional(),
});
export type AppointmentListQuery = z.infer<typeof appointmentListQuery>;

export const createHoldSchema = z.object({
  branch_id: z.uuid(),
  staff_id: z.uuid(),
  service_ids: z.array(z.uuid()).min(1).max(10),
  starts_at: isoDateTime,
});
export type CreateHoldInput = z.infer<typeof createHoldSchema>;
