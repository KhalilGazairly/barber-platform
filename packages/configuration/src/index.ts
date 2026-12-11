import { z } from 'zod';

export const PLATFORM_DEFAULTS = {
  country: 'EG',
  currency: 'EGP',
  timezone: 'Africa/Cairo',
  language: 'ar',
} as const;

const bool = z
  .union([z.boolean(), z.string()])
  .transform((v) => (typeof v === 'boolean' ? v : ['1', 'true', 'yes', 'on'].includes(v.toLowerCase())));

/** API environment schema. Validated at boot; the process exits on error. */
export const apiEnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().default(3000),
    DATABASE_URL: z.string().url(),
    REDIS_URL: z.string().url().default('redis://localhost:6379'),
    JWT_ACCESS_SECRET: z.string().min(32),
    JWT_CUSTOMER_ACCESS_SECRET: z.string().min(32),
    OTP_HMAC_SECRET: z.string().min(32),
    REFRESH_TOKEN_HMAC_SECRET: z.string().min(32),
    JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),
    SMS_DRIVER: z.enum(['console', 'http']).default('console'),
    SMS_HTTP_URL: z.string().optional(),
    SMS_HTTP_API_KEY: z.string().optional(),
    SMS_SENDER_ID: z.string().optional(),
    PUSH_DRIVER: z.enum(['log', 'fcm']).default('log'),
    FCM_SERVICE_ACCOUNT_BASE64: z.string().optional(),
    /** Where uploaded images live: `local` disk (development) or an S3-compatible bucket. */
    STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
    LOCAL_UPLOAD_DIR: z.string().default('var/uploads'),
    /** Public base URL the stored files are served from (local default: this API's /uploads). */
    /** Absolute URL, or a path such as /uploads when the apps are served from the API's origin. */
    PUBLIC_UPLOADS_URL: z.union([z.string().url(), z.string().regex(/^\/(?!\/)[A-Za-z0-9._~\/-]*$/)]).optional(),
    S3_ENDPOINT: z.string().optional(),
    S3_REGION: z.string().default('us-east-1'),
    S3_BUCKET: z.string().optional(),
    S3_ACCESS_KEY_ID: z.string().optional(),
    S3_SECRET_ACCESS_KEY: z.string().optional(),
    S3_FORCE_PATH_STYLE: bool.default(false),
    JOBS_ENABLED: bool.default(true),
    CORS_ORIGINS: z.string().default(''),
    /**
     * A public trial server without paid services: verification codes are returned to the app
     * instead of sent by SMS, push is logged and uploads stay on the server's disk. Never set it
     * on a server with real customers.
     */
    DEMO_MODE: bool.default(false),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === 'production' && !env.DEMO_MODE && env.SMS_DRIVER === 'console') {
      ctx.addIssue({ code: 'custom', path: ['SMS_DRIVER'], message: 'console SMS driver is not allowed in production' });
    }
    if (env.NODE_ENV === 'production' && !env.DEMO_MODE && env.PUSH_DRIVER === 'log') {
      ctx.addIssue({ code: 'custom', path: ['PUSH_DRIVER'], message: 'log push driver is not allowed in production' });
    }
    if (env.PUSH_DRIVER === 'fcm' && !env.FCM_SERVICE_ACCOUNT_BASE64) {
      ctx.addIssue({ code: 'custom', path: ['FCM_SERVICE_ACCOUNT_BASE64'], message: 'FCM_SERVICE_ACCOUNT_BASE64 is required for the fcm push driver' });
    }
    if (env.NODE_ENV === 'production' && !env.DEMO_MODE && env.STORAGE_DRIVER === 'local') {
      ctx.addIssue({ code: 'custom', path: ['STORAGE_DRIVER'], message: 'local storage is not allowed in production (containers are stateless): use s3' });
    }
    if (env.STORAGE_DRIVER === 's3' && (!env.S3_BUCKET || !env.PUBLIC_UPLOADS_URL)) {
      ctx.addIssue({ code: 'custom', path: ['S3_BUCKET'], message: 'S3_BUCKET and PUBLIC_UPLOADS_URL are required for the s3 storage driver' });
    }
    if (env.SMS_DRIVER === 'http' && (!env.SMS_HTTP_URL || !env.SMS_HTTP_API_KEY)) {
      ctx.addIssue({ code: 'custom', path: ['SMS_HTTP_URL'], message: 'SMS_HTTP_URL and SMS_HTTP_API_KEY are required for the http driver' });
    }
  });
export type ApiEnv = z.infer<typeof apiEnvSchema>;

export function loadApiEnv(source: Record<string, string | undefined> = process.env): ApiEnv {
  const parsed = apiEnvSchema.safeParse(source);
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment configuration:\n${msg}`);
  }
  return parsed.data;
}
