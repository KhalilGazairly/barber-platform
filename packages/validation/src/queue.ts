import { z } from 'zod';
import { nonEmpty, phone } from './common';

export const joinQueueSchema = z
  .object({
    branch_id: z.uuid(),
    customer_id: z.uuid().optional(),
    /** walk-in without an existing customer record */
    guest: z.object({ full_name: nonEmpty(120), phone }).optional(),
    service_ids: z.array(z.uuid()).min(1).max(10),
    /** customer choice; omit for automatic assignment */
    requested_staff_id: z.uuid().optional(),
  })
  .refine((v) => !!v.customer_id !== !!v.guest, { message: 'Provide exactly one of customer_id or guest' });
export type JoinQueueInput = z.infer<typeof joinQueueSchema>;

export const customerJoinQueueSchema = z.object({
  branch_id: z.uuid(),
  service_ids: z.array(z.uuid()).min(1).max(10),
  requested_staff_id: z.uuid().optional(),
});
export type CustomerJoinQueueInput = z.infer<typeof customerJoinQueueSchema>;

export const assignQueueEntrySchema = z.object({ staff_id: z.uuid() });
export type AssignQueueEntryInput = z.infer<typeof assignQueueEntrySchema>;

export const queueActionSchema = z.object({ reason: z.string().max(300).optional() });
export type QueueActionInput = z.infer<typeof queueActionSchema>;

export const currentQueueQuery = z.object({ branch_id: z.uuid() });
export type CurrentQueueQuery = z.infer<typeof currentQueueQuery>;

export const updateQueueSchema = z
  .object({
    status: z.enum(['open', 'paused', 'closed']).optional(),
    assignment_mode: z.enum(['customer_choice', 'automatic', 'both']).optional(),
  })
  .refine((v) => v.status || v.assignment_mode, { message: 'Nothing to update' });
export type UpdateQueueInput = z.infer<typeof updateQueueSchema>;
