import { z } from 'zod';
import { language, nonEmpty, otpCode, password, phone, slug } from './common';

export const sendOtpSchema = z.object({
  phone,
  purpose: z.enum(['register', 'login', 'reset_password', 'verify_phone']),
});
export type SendOtpInput = z.infer<typeof sendOtpSchema>;

export const verifyOtpSchema = z.object({
  phone,
  purpose: z.enum(['register', 'login', 'reset_password', 'verify_phone']),
  code: otpCode,
});
export type VerifyOtpInput = z.infer<typeof verifyOtpSchema>;

/** Self registration of a salon owner (decision #6). */
export const registerSchema = z.object({
  full_name: nonEmpty(120),
  phone,
  email: z.email().optional(),
  password,
  /** Token returned by verify-otp for purpose=register. */
  phone_verification_token: z.string().min(20).max(200),
  preferred_language: language.default('ar'),
  salon: z.object({
    name: nonEmpty(120),
    slug: slug.optional(),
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
export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z.object({
  phone,
  password: z.string().min(1).max(128),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const refreshSchema = z.object({ refresh_token: z.string().min(20).max(300) });
export type RefreshInput = z.infer<typeof refreshSchema>;

export const resetPasswordSchema = z.object({
  phone,
  phone_verification_token: z.string().min(20).max(200),
  new_password: password,
});
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;

/* ---- customer (salon-local) auth ---- */
export const customerSendOtpSchema = z.object({ salon_id: z.uuid(), phone });
export type CustomerSendOtpInput = z.infer<typeof customerSendOtpSchema>;

export const customerVerifyOtpSchema = z.object({
  salon_id: z.uuid(),
  phone,
  code: otpCode,
  /** Required when the phone is not yet a customer of this salon. */
  full_name: nonEmpty(120).optional(),
  preferred_language: language.optional(),
});
export type CustomerVerifyOtpInput = z.infer<typeof customerVerifyOtpSchema>;
