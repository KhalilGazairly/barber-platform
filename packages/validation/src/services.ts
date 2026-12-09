import { z } from 'zod';
import { money, nonEmpty } from './common';

export const createServiceCategorySchema = z.object({
  name_ar: nonEmpty(100),
  name_en: z.string().max(100).optional(),
  sort_order: z.number().int().default(0),
});
export type CreateServiceCategoryInput = z.infer<typeof createServiceCategorySchema>;

export const createServiceSchema = z.object({
  name_ar: nonEmpty(120),
  name_en: z.string().max(120).optional(),
  description: z.string().max(1000).optional(),
  category_id: z.uuid().optional(),
  default_price: money,
  default_duration_minutes: z.number().int().min(5).max(600),
  buffer_minutes: z.number().int().min(0).max(120).optional(),
  is_bookable_online: z.boolean().default(true),
  sort_order: z.number().int().default(0),
});
export type CreateServiceInput = z.infer<typeof createServiceSchema>;

export const updateServiceSchema = z
  .object({
    name_ar: nonEmpty(120),
    name_en: z.string().max(120).nullable(),
    description: z.string().max(1000).nullable(),
    category_id: z.uuid().nullable(),
    default_price: money,
    default_duration_minutes: z.number().int().min(5).max(600),
    buffer_minutes: z.number().int().min(0).max(120).nullable(),
    is_active: z.boolean(),
    is_bookable_online: z.boolean(),
    sort_order: z.number().int(),
  })
  .partial();
export type UpdateServiceInput = z.infer<typeof updateServiceSchema>;

export const setBranchServicesSchema = z.object({
  services: z
    .array(
      z.object({
        service_id: z.uuid(),
        price: money.nullable().optional(),
        duration_minutes: z.number().int().min(5).max(600).nullable().optional(),
        is_available: z.boolean().default(true),
      }),
    )
    .max(500),
});
export type SetBranchServicesInput = z.infer<typeof setBranchServicesSchema>;

export const serviceListQuery = z.object({
  branch_id: z.uuid().optional(),
  include_inactive: z.enum(['true', 'false']).optional(),
});
export type ServiceListQuery = z.infer<typeof serviceListQuery>;
