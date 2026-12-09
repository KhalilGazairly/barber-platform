import { Injectable, Logger } from '@nestjs/common';
import { PLATFORM_DEFAULTS } from '@barber/configuration';
import { zonedParts } from '../../common/utils/time';
import { TenantDb } from '../../database/tenant-db.service';
import { CampaignsService } from '../marketing/campaigns.service';
import { NotificationDispatcher } from '../notifications/dispatcher.service';
import { NotificationsService } from '../notifications/notifications.service';
import { SubscriptionService } from '../saas/subscription.service';

export const MEMBERSHIP_EXPIRY_NOTICE_DAYS = 3;

export type JobName =
  | 'notifications.dispatch' | 'campaigns.dispatch' | 'subscriptions.expire'
  | 'memberships.expire' | 'rewards.expire' | 'holds.cleanup' | 'birthdays.send';

/**
 * Background work. Each job iterates active salons (SECURITY DEFINER helper) and
 * runs inside that salon's RLS context, so jobs obey the same isolation as requests.
 * The methods are deterministic in `now` so they can be tested without Redis.
 */
@Injectable()
export class JobsService {
  private readonly logger = new Logger('Jobs');

  constructor(
    private readonly db: TenantDb,
    private readonly dispatcher: NotificationDispatcher,
    private readonly notifications: NotificationsService,
    private readonly campaigns: CampaignsService,
    private readonly subscriptions: SubscriptionService,
  ) {}

  async salons(): Promise<string[]> {
    const rows = await this.db.global.$queryRaw<{ id: string }[]>`SELECT job_active_salon_ids()::text AS id`;
    return rows.map((r) => r.id);
  }

  private async each(name: string, fn: (salonId: string) => Promise<number>): Promise<number> {
    let total = 0;
    for (const id of await this.salons()) {
      try {
        total += await fn(id);
      } catch (e) {
        // one salon's failure must not stop the others
        this.logger.error(`${name} failed for salon ${id}: ${(e as Error).message}`);
      }
    }
    return total;
  }

  async run(name: JobName, now = new Date()): Promise<number> {
    switch (name) {
      case 'notifications.dispatch': return this.each(name, async (id) => (await this.dispatcher.dispatch(id, now)).sent);
      case 'campaigns.dispatch': return this.each(name, (id) => this.campaigns.dispatchDue(id, now));
      case 'subscriptions.expire': return this.subscriptions.expireDue(now);
      case 'memberships.expire': return this.each(name, (id) => this.expireMemberships(id, now));
      case 'rewards.expire': return this.each(name, (id) => this.expireRewards(id, now));
      case 'holds.cleanup': return this.each(name, (id) => this.cleanupHolds(id, now));
      case 'birthdays.send': return this.each(name, (id) => this.birthdays(id, now));
    }
  }

  /** Expires ended memberships and warns customers MEMBERSHIP_EXPIRY_NOTICE_DAYS before the end (once). */
  expireMemberships(salonId: string, now: Date): Promise<number> {
    return this.db.run({ salonId }, async (tx) => {
      const expired = await tx.customer_memberships.updateMany({ where: { salon_id: salonId, status: 'active', ends_at: { lte: now } }, data: { status: 'expired' } });
      const soon = await tx.customer_memberships.findMany({
        where: { salon_id: salonId, status: 'active', expiry_notified_at: null, ends_at: { gt: now, lte: new Date(now.getTime() + MEMBERSHIP_EXPIRY_NOTICE_DAYS * 86_400_000) } },
      });
      for (const m of soon) {
        const snap = m.plan_snapshot as { name_ar: string; name_en: string | null };
        const p = zonedParts(m.ends_at, PLATFORM_DEFAULTS.timezone);
        await this.notifications.enqueue(tx, {
          salonId, customerId: m.customer_id, type: 'membership_expiring', dedupeKey: `membership-expiring:${m.id}`,
          vars: { plan_name: snap.name_ar, date: `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}` },
          data: { customer_membership_id: m.id },
        });
        await tx.customer_memberships.update({ where: { id: m.id }, data: { expiry_notified_at: now } });
      }
      return expired.count + soon.length;
    });
  }

  /** Unused reward codes expire; the points were spent at redemption (D: no automatic refund of points). */
  expireRewards(salonId: string, now: Date): Promise<number> {
    return this.db.run({ salonId }, async (tx) =>
      (await tx.reward_redemptions.updateMany({ where: { salon_id: salonId, status: 'issued', expires_at: { lte: now } }, data: { status: 'expired' } })).count);
  }

  cleanupHolds(salonId: string, now: Date): Promise<number> {
    return this.db.run({ salonId }, async (tx) => (await tx.booking_holds.deleteMany({ where: { salon_id: salonId, expires_at: { lte: now } } })).count);
  }

  /** Birthday greetings are promotional: only for customers with marketing push consent (BR-N-2). Once per year. */
  birthdays(salonId: string, now: Date): Promise<number> {
    return this.db.run({ salonId }, async (tx) => {
      const p = zonedParts(now, PLATFORM_DEFAULTS.timezone);
      const rows = await tx.$queryRaw<{ id: string }[]>`
        SELECT c.id::text FROM customers c
         WHERE c.salon_id = ${salonId}::uuid AND c.deleted_at IS NULL AND c.status = 'active' AND c.birth_date IS NOT NULL
           AND extract(month FROM c.birth_date) = ${p.month} AND extract(day FROM c.birth_date) = ${p.day}
           AND (SELECT cc.granted FROM customer_consents cc WHERE cc.customer_id = c.id AND cc.consent_type = 'marketing_push'
                 ORDER BY cc.created_at DESC, cc.id DESC LIMIT 1) IS TRUE`;
      const salon = await tx.salons.findUniqueOrThrow({ where: { id: salonId }, select: { name: true } });
      let n = 0;
      for (const r of rows) {
        const id = await this.notifications.enqueue(tx, {
          salonId, customerId: r.id, type: 'birthday_offer', vars: { salon_name: salon.name },
          dedupeKey: `birthday:${r.id}:${p.year}`, isMarketing: true,
        });
        if (id) n++;
      }
      return n;
    });
  }
}
