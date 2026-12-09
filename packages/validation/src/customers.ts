import { z } from 'zod';
import { isoDate, language, nonEmpty, phone } from './common';

export const createCustomerSchema = z.object({
  full_name: nonEmpty(120),
  phone,
  email: z.email().optional(),
  gender: z.enum(['male', 'female', 'unspecified']).default('unspecified'),
  birth_date: isoDate.optional(),
  preferred_language: language.default('ar'),
  preferred_staff_id: z.uuid().optional(),
  favorite_haircut: z.string().max(200).optional(),
  marketing_consent: z.boolean().optional(),
});
export type CreateCustomerInput = z.infer<typeof createCustomerSchema>;

export const updateCustomerSchema = z
  .object({
    full_name: nonEmpty(120),
    phone,
    email: z.email().nullable(),
    gender: z.enum(['male', 'female', 'unspecified']),
    birth_date: isoDate.nullable(),
    preferred_language: language,
    status: z.enum(['active', 'blocked']),
    preferred_staff_id: z.uuid().nullable(),
    favorite_haircut: z.string().max(200).nullable(),
    hair_notes: z.string().max(1000).nullable(),
    operational_push_enabled: z.boolean(),
    operational_sms_enabled: z.boolean(),
  })
  .partial();
export type UpdateCustomerInput = z.infer<typeof updateCustomerSchema>;

export const customerListQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  page_size: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(100).optional(),
  sort: z.enum(['name', 'created_at', 'last_visit']).default('created_at'),
  order: z.enum(['asc', 'desc']).default('desc'),
});
export type CustomerListQuery = z.infer<typeof customerListQuery>;

export const createCustomerNoteSchema = z.object({ body: nonEmpty(2000), is_pinned: z.boolean().default(false) });
export type CreateCustomerNoteInput = z.infer<typeof createCustomerNoteSchema>;

export const setConsentsSchema = z.object({
  marketing_push: z.boolean().optional(),
  marketing_sms: z.boolean().optional(),
  marketing_email: z.boolean().optional(),
});
export type SetConsentsInput = z.infer<typeof setConsentsSchema>;

export const registerDeviceSchema = z.object({
  fcm_token: z.string().min(20).max(4096),
  platform: z.enum(['ios', 'android', 'web']),
});
export type RegisterDeviceInput = z.infer<typeof registerDeviceSchema>;

export const updateCustomerProfileSchema = z
  .object({
    full_name: nonEmpty(120),
    email: z.email().nullable(),
    gender: z.enum(['male', 'female', 'unspecified']),
    birth_date: isoDate.nullable(),
    preferred_language: language,
    preferred_staff_id: z.uuid().nullable(),
    favorite_haircut: z.string().max(200).nullable(),
    operational_push_enabled: z.boolean(),
    operational_sms_enabled: z.boolean(),
  })
  .partial();
export type UpdateCustomerProfileInput = z.infer<typeof updateCustomerProfileSchema>;

export const customerRefreshSchema = z.object({ salon_id: z.uuid(), refresh_token: z.string().min(20).max(300) });
export type CustomerRefreshInput = z.infer<typeof customerRefreshSchema>;

export const directoryQuery = z.object({
  search: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  page_size: z.coerce.number().int().min(1).max(50).default(20),
});
export type DirectoryQuery = z.infer<typeof directoryQuery>;
