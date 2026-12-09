import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Tx } from '../../database/tenant-db.service';

export interface EnqueueInput {
  salonId: string;
  customerId: string;
  type: string;
  vars: Record<string, string | number>;
  dedupeKey: string;
  data?: Record<string, unknown>;
  scheduledFor?: Date;
  isMarketing?: boolean;
}

export function renderTemplate(tpl: string, vars: Record<string, string | number>): string {
  return tpl.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k: string) => (vars[k] !== undefined ? String(vars[k]) : ''));
}

/**
 * Persists notifications inside the business transaction (outbox pattern).
 * The dispatcher job delivers them via FCM. Dedupe keys make enqueue idempotent
 * (BR-N-1); operational preferences are respected at enqueue time (BR-N-3).
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger('Notifications');

  async enqueue(tx: Tx, n: EnqueueInput): Promise<string | null> {
    const customer = await tx.customers.findFirst({
      where: { id: n.customerId, salon_id: n.salonId },
      select: { preferred_language: true, customer_preferences: { select: { operational_push_enabled: true } } },
    });
    if (!customer) return null;
    const tpl =
      (await tx.notification_templates.findFirst({ where: { salon_id: n.salonId, type: n.type, channel: 'push', language: customer.preferred_language, is_active: true } })) ??
      (await tx.notification_templates.findFirst({ where: { salon_id: null, type: n.type, channel: 'push', language: customer.preferred_language, is_active: true } }));
    if (!tpl) {
      this.logger.warn(`No template for ${n.type}/${customer.preferred_language}`);
      return null;
    }
    const pushAllowed = n.isMarketing ? true : customer.customer_preferences?.operational_push_enabled ?? true;
    const rows = await tx.$queryRaw<{ id: string }[]>`
      INSERT INTO notifications (salon_id, customer_id, type, channel, title, body, data, is_marketing, status, dedupe_key, scheduled_for)
      VALUES (${n.salonId}::uuid, ${n.customerId}::uuid, ${n.type}, 'push', ${renderTemplate(tpl.title_template, n.vars)},
              ${renderTemplate(tpl.body_template, n.vars)}, ${JSON.stringify(n.data ?? {})}::jsonb, ${n.isMarketing ?? false},
              ${pushAllowed ? (n.scheduledFor ? 'scheduled' : 'pending') : 'skipped'}::notification_status, ${n.dedupeKey}, ${n.scheduledFor ?? null})
      ON CONFLICT (salon_id, dedupe_key) DO NOTHING
      RETURNING id`;
    return rows[0]?.id ?? null;
  }

  /** Cancels scheduled notifications whose dedupe key starts with a prefix (e.g. reminders of a cancelled booking). */
  async cancelScheduled(tx: Tx, salonId: string, dedupePrefix: string): Promise<void> {
    await tx.notifications.updateMany({
      where: { salon_id: salonId, status: 'scheduled', dedupe_key: { startsWith: dedupePrefix } },
      data: { status: 'cancelled' },
    });
  }

  listForCustomer(tx: Tx, salonId: string, customerId: string) {
    return tx.notifications.findMany({
      where: { salon_id: salonId, customer_id: customerId, status: { in: ['sent', 'pending'] } },
      orderBy: { created_at: 'desc' }, take: 50,
    });
  }
}

export type { Prisma };
