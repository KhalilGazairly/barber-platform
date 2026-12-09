import { Injectable } from '@nestjs/common';
import { Prisma, marketing_campaigns } from '@prisma/client';
import { ERROR_CODES } from '@barber/shared-types';
import { AudienceFilter, CreateCampaignInput, ScheduleCampaignInput } from '@barber/validation';
import { RequestMeta, TenantContext } from '../../common/auth-context';
import { AppError } from '../../common/errors/app-error';
import { TenantDb, Tx } from '../../database/tenant-db.service';
import { AuditService } from '../audit/audit.service';

const PAID = Prisma.sql`('paid','partially_paid','partially_refunded')`;

/**
 * Marketing campaigns. Only customers whose LATEST marketing_push consent is
 * granted receive a message (BR-N-2); everyone else is recorded as skipped.
 */
@Injectable()
export class CampaignsService {
  constructor(private readonly db: TenantDb, private readonly audit: AuditService) {}

  /** Audience query shared by the preview and the send. */
  private async audience(tx: Tx, salonId: string, f: AudienceFilter): Promise<{ id: string; consent: boolean | null }[]> {
    const conds: Prisma.Sql[] = [Prisma.sql`c.salon_id = ${salonId}::uuid`, Prisma.sql`c.deleted_at IS NULL`, Prisma.sql`c.status = 'active'`];
    if (f.gender) conds.push(Prisma.sql`c.gender = ${f.gender}::customer_gender`);
    if (f.branch_id) conds.push(Prisma.sql`EXISTS (SELECT 1 FROM invoices i WHERE i.customer_id = c.id AND i.branch_id = ${f.branch_id}::uuid AND i.status IN ${PAID})`);
    if (f.min_visits) conds.push(Prisma.sql`(SELECT count(*) FROM invoices i WHERE i.customer_id = c.id AND i.status IN ${PAID}) >= ${f.min_visits}`);
    if (f.inactive_days) {
      conds.push(Prisma.sql`NOT EXISTS (SELECT 1 FROM invoices i WHERE i.customer_id = c.id AND i.status IN ${PAID}
                                         AND i.issued_at > now() - make_interval(days => ${f.inactive_days}::int))`);
    }
    return tx.$queryRaw<{ id: string; consent: boolean | null }[]>`
      SELECT c.id::text AS id,
             (SELECT cc.granted FROM customer_consents cc
               WHERE cc.customer_id = c.id AND cc.consent_type = 'marketing_push'
               ORDER BY cc.created_at DESC, cc.id DESC LIMIT 1) AS consent
        FROM customers c
       WHERE ${Prisma.join(conds, ' AND ')}`;
  }

  list(ctx: TenantContext) {
    return this.db.run(ctx.db, (tx) => tx.marketing_campaigns.findMany({ where: { salon_id: ctx.salonId }, orderBy: { created_at: 'desc' }, take: 100 }));
  }

  get(ctx: TenantContext, id: string) {
    return this.db.run(ctx.db, async (tx) => {
      const c = await tx.marketing_campaigns.findFirst({ where: { id, salon_id: ctx.salonId } });
      if (!c) throw AppError.notFound('Campaign');
      const counts = await tx.campaign_recipients.groupBy({ by: ['status'], where: { campaign_id: id }, _count: { _all: true } });
      return { ...c, recipients: Object.fromEntries(counts.map((r) => [r.status, r._count._all])) };
    });
  }

  preview(ctx: TenantContext, filter: AudienceFilter) {
    return this.db.run(ctx.db, async (tx) => {
      const rows = await this.audience(tx, ctx.salonId, filter);
      return { matched: rows.length, with_consent: rows.filter((r) => r.consent === true).length };
    });
  }

  create(ctx: TenantContext, input: CreateCampaignInput, meta: RequestMeta) {
    return this.db.run(ctx.db, async (tx) => {
      const c = await tx.marketing_campaigns.create({
        data: {
          salon_id: ctx.salonId, name: input.name, channel: input.channel, title: input.title, body: input.body,
          audience_filter: input.audience_filter as Prisma.InputJsonValue, created_by_user_id: ctx.userId,
        },
      });
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: 'campaign.create', entityType: 'campaign', entityId: c.id, after: c, meta });
      return c;
    });
  }

  schedule(ctx: TenantContext, id: string, input: ScheduleCampaignInput, meta: RequestMeta) {
    return this.db.run(ctx.db, async (tx) => {
      const c = await tx.marketing_campaigns.findFirst({ where: { id, salon_id: ctx.salonId } });
      if (!c) throw AppError.notFound('Campaign');
      if (c.status !== 'draft') throw AppError.unprocessable(ERROR_CODES.INVALID_STATUS_TRANSITION, `Campaign is ${c.status}`);
      const at = input.scheduled_at ? new Date(input.scheduled_at) : new Date();
      const updated = await tx.marketing_campaigns.update({ where: { id }, data: { status: 'scheduled', scheduled_at: at } });
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: 'campaign.schedule', entityType: 'campaign', entityId: id, after: updated, meta });
      return updated;
    });
  }

  cancel(ctx: TenantContext, id: string, meta: RequestMeta) {
    return this.db.run(ctx.db, async (tx) => {
      const c = await tx.marketing_campaigns.findFirst({ where: { id, salon_id: ctx.salonId } });
      if (!c) throw AppError.notFound('Campaign');
      if (!['draft', 'scheduled'].includes(c.status)) throw AppError.unprocessable(ERROR_CODES.INVALID_STATUS_TRANSITION, `Campaign is ${c.status}`);
      const updated = await tx.marketing_campaigns.update({ where: { id }, data: { status: 'cancelled' } });
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: 'campaign.cancel', entityType: 'campaign', entityId: id, after: updated, meta });
      return updated;
    });
  }

  /** Job: materialises recipients and marketing notifications of due campaigns. */
  async dispatchDue(salonId: string, now: Date): Promise<number> {
    return this.db.run({ salonId }, async (tx) => {
      const due = await tx.$queryRaw<{ id: string }[]>`
        SELECT id::text FROM marketing_campaigns
         WHERE salon_id = ${salonId}::uuid AND status = 'scheduled' AND scheduled_at <= ${now}
         FOR UPDATE SKIP LOCKED`;
      for (const { id } of due) {
        const c = await tx.marketing_campaigns.update({ where: { id }, data: { status: 'sending' } });
        await this.materialise(tx, c);
      }
      return due.length;
    }, { timeoutMs: 120_000 });
  }

  private async materialise(tx: Tx, c: marketing_campaigns) {
    const rows = await this.audience(tx, c.salon_id, c.audience_filter as AudienceFilter);
    let sent = 0;
    for (const r of rows) {
      if (r.consent !== true) {
        await tx.campaign_recipients.create({ data: { salon_id: c.salon_id, campaign_id: c.id, customer_id: r.id, status: 'skipped_no_consent' } });
        continue;
      }
      const [n] = await tx.$queryRaw<{ id: string }[]>`
        INSERT INTO notifications (salon_id, customer_id, type, channel, title, body, data, is_marketing, status, dedupe_key)
        VALUES (${c.salon_id}::uuid, ${r.id}::uuid, 'campaign', 'push', ${c.title}, ${c.body},
                ${JSON.stringify({ campaign_id: c.id })}::jsonb, true, 'pending', ${`campaign:${c.id}:${r.id}`})
        ON CONFLICT (salon_id, dedupe_key) DO UPDATE SET updated_at = now()
        RETURNING id::text`;
      await tx.campaign_recipients.create({ data: { salon_id: c.salon_id, campaign_id: c.id, customer_id: r.id, status: 'pending', notification_id: n.id } });
      sent++;
    }
    await tx.marketing_campaigns.update({ where: { id: c.id }, data: { status: 'sent', sent_at: new Date(), recipients_count: sent } });
  }
}
