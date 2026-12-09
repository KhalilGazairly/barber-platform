import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { TenantDb } from '../../database/tenant-db.service';
import { PushService } from '../messaging/push.service';

export const MAX_PUSH_ATTEMPTS = 3;

/**
 * Delivers the notification outbox: pending rows and scheduled rows that are due.
 * Rows are claimed with FOR UPDATE SKIP LOCKED so several workers never send the
 * same notification twice. Invalid device tokens are revoked; failures are
 * retried up to MAX_PUSH_ATTEMPTS and every attempt is logged.
 */
@Injectable()
export class NotificationDispatcher {
  private readonly logger = new Logger('NotificationDispatcher');

  constructor(private readonly db: TenantDb, private readonly push: PushService) {}

  async dispatch(salonId: string, now = new Date(), batch = 200): Promise<{ sent: number; failed: number; skipped: number }> {
    return this.db.run({ salonId }, async (tx) => {
      const claimed = await tx.$queryRaw<{ id: string }[]>`
        SELECT id::text FROM notifications
         WHERE salon_id = ${salonId}::uuid AND channel = 'push' AND customer_id IS NOT NULL
           AND (status = 'pending' OR (status = 'scheduled' AND scheduled_for <= ${now}))
         ORDER BY created_at
         LIMIT ${batch}
         FOR UPDATE SKIP LOCKED`;
      const out = { sent: 0, failed: 0, skipped: 0 };
      for (const { id } of claimed) {
        const n = await tx.notifications.findUniqueOrThrow({ where: { id } });
        const devices = await tx.customer_devices.findMany({ where: { customer_id: n.customer_id!, revoked_at: null }, select: { id: true, fcm_token: true } });
        if (!devices.length) {
          await tx.notifications.update({ where: { id }, data: { status: 'skipped', failure_reason: 'no_device' } });
          await tx.campaign_recipients.updateMany({ where: { notification_id: id }, data: { status: 'skipped_no_device' } });
          out.skipped++;
          continue;
        }
        const attempt = (await tx.notification_logs.count({ where: { notification_id: id } })) + 1;
        const data: Record<string, string> = { notification_id: id, type: n.type };
        for (const [k, v] of Object.entries((n.data ?? {}) as Record<string, unknown>)) data[k] = typeof v === 'string' ? v : JSON.stringify(v);
        let results;
        try {
          results = await this.push.send(devices.map((d) => d.fcm_token), { title: n.title, body: n.body, data });
        } catch (e) {
          results = devices.map((d) => ({ token: d.fcm_token, ok: false, invalidToken: false, error: (e as Error).message }));
        }
        const ok = results.some((r) => r.ok);
        const invalid = results.filter((r) => r.invalidToken).map((r) => r.token);
        if (invalid.length) await tx.customer_devices.updateMany({ where: { fcm_token: { in: invalid } }, data: { revoked_at: now } });
        await tx.notification_logs.create({
          data: {
            salon_id: salonId, notification_id: id, attempt, provider: this.push.provider, status: ok ? 'sent' : 'failed',
            response: results as unknown as Prisma.InputJsonValue, error: ok ? null : results.map((r) => r.error).filter(Boolean).join('; ').slice(0, 500) || 'delivery failed',
          },
        });
        if (ok) {
          await tx.notifications.update({ where: { id }, data: { status: 'sent', sent_at: now, failure_reason: null } });
          await tx.campaign_recipients.updateMany({ where: { notification_id: id }, data: { status: 'sent' } });
          out.sent++;
        } else {
          const final = attempt >= MAX_PUSH_ATTEMPTS || invalid.length === devices.length;
          await tx.notifications.update({ where: { id }, data: { status: final ? 'failed' : n.status, failure_reason: 'delivery failed' } });
          if (final) await tx.campaign_recipients.updateMany({ where: { notification_id: id }, data: { status: 'failed' } });
          out.failed++;
        }
      }
      if (claimed.length) this.logger.debug(`salon ${salonId}: ${JSON.stringify(out)}`);
      return out;
    }, { timeoutMs: 120_000 });
  }
}
