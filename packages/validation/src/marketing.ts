import { z } from 'zod';
import { isoDate, isoDateTime, nonEmpty } from './common';

export const audienceFilterSchema = z.object({
  /** customers with at least one paid visit in this branch */
  branch_id: z.uuid().optional(),
  gender: z.enum(['male', 'female', 'unspecified']).optional(),
  min_visits: z.number().int().min(1).max(1000).optional(),
  /** no paid visit in the last N days */
  inactive_days: z.number().int().min(1).max(3650).optional(),
});
export type AudienceFilter = z.infer<typeof audienceFilterSchema>;

export const createCampaignSchema = z.object({
  name: nonEmpty(120),
  /** Push only for now; marketing SMS needs an approved sender and is not enabled. */
  channel: z.literal('push').default('push'),
  title: nonEmpty(80),
  body: nonEmpty(500),
  audience_filter: audienceFilterSchema.default({}),
});
export type CreateCampaignInput = z.infer<typeof createCampaignSchema>;

export const scheduleCampaignSchema = z.object({ scheduled_at: isoDateTime.optional() });
export type ScheduleCampaignInput = z.infer<typeof scheduleCampaignSchema>;

export const createReviewSchema = z.object({
  rating: z.number().int().min(1).max(5),
  comment: z.string().trim().max(1000).optional(),
});
export type CreateReviewInput = z.infer<typeof createReviewSchema>;

export const replyReviewSchema = z.object({ reply: nonEmpty(1000) });
export type ReplyReviewInput = z.infer<typeof replyReviewSchema>;

export const reviewListQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  page_size: z.coerce.number().int().min(1).max(100).default(20),
  staff_id: z.uuid().optional(),
  branch_id: z.uuid().optional(),
  rating: z.coerce.number().int().min(1).max(5).optional(),
});
export type ReviewListQuery = z.infer<typeof reviewListQuery>;

export const reportRangeQuery = z
  .object({ from: isoDate, to: isoDate, branch_id: z.uuid().optional() })
  .refine((v) => v.to >= v.from, { message: 'to must be on or after from', path: ['to'] })
  .refine((v) => (Date.parse(v.to) - Date.parse(v.from)) / 86_400_000 <= 366, { message: 'Range is limited to one year', path: ['to'] });
export type ReportRangeQuery = z.infer<typeof reportRangeQuery>;

export const dashboardQuery = z.object({ branch_id: z.uuid().optional(), date: isoDate.optional() });
export type DashboardQuery = z.infer<typeof dashboardQuery>;
