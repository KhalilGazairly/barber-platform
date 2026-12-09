import { Injectable } from '@nestjs/common';
import { subscription_plans } from '@prisma/client';
import { ERROR_CODES } from '@barber/shared-types';
import { CancelSubscriptionInput } from '@barber/validation';
import { TenantContext, RequestMeta } from '../../common/auth-context';
import { AppError } from '../../common/errors/app-error';
import { TenantDb, Tx } from '../../database/tenant-db.service';
import { AuditService } from '../audit/audit.service';

export function planSnapshot(p: subscription_plans) {
  return {
    code: p.code, name_ar: p.name_ar, name_en: p.name_en, price_monthly: p.price_monthly.toString(),
    currency: p.currency, max_branches: p.max_branches, max_staff: p.max_staff, features: p.features,
  };
}

@Injectable()
export class SubscriptionService {
  constructor(private readonly db: TenantDb, private readonly audit: AuditService) {}

  listPlans() {
    return this.db.global.subscription_plans.findMany({ where: { is_active: true }, orderBy: { sort_order: 'asc' } });
  }

  /** Creates the initial trial subscription during registration (BR-S-1). */
  async startTrial(tx: Tx, salonId: string, now = new Date()) {
    const plan = await tx.subscription_plans.findFirst({ where: { is_default_trial: true, is_active: true } });
    if (!plan) throw new Error('No default trial plan configured');
    const end = new Date(now.getTime() + plan.trial_days * 86_400_000);
    return tx.salon_subscriptions.create({
      data: {
        salon_id: salonId, plan_id: plan.id, status: 'trial', plan_snapshot: planSnapshot(plan),
        trial_ends_at: end, current_period_start: now, current_period_end: end,
      },
    });
  }

  async current(ctx: TenantContext) {
    return this.db.run(ctx.db, async (tx) => {
      const sub = await tx.salon_subscriptions.findFirst({
        where: { salon_id: ctx.salonId },
        orderBy: { created_at: 'desc' },
        include: { subscription_plans: true },
      });
      if (!sub) throw AppError.notFound('Subscription');
      const [branches, staff] = await Promise.all([
        tx.branches.count({ where: { salon_id: ctx.salonId, is_active: true } }),
        tx.staff.count({ where: { salon_id: ctx.salonId, status: 'active' } }),
      ]);
      return {
        ...sub,
        plan: sub.subscription_plans,
        subscription_plans: undefined,
        usage: { branches, staff, max_branches: sub.subscription_plans.max_branches, max_staff: sub.subscription_plans.max_staff },
      };
    });
  }

  /**
   * Changes the plan of the current subscription. Status is unchanged: a trial
   * stays a trial; a paid period is activated when the platform records a payment.
   * Downgrades are refused if current usage exceeds the new plan's limits.
   */
  async changePlan(ctx: TenantContext, planCode: string, meta: RequestMeta) {
    const plan = await this.db.global.subscription_plans.findFirst({ where: { code: planCode, is_active: true } });
    if (!plan) throw AppError.notFound('Plan');
    return this.db.run(ctx.db, async (tx) => {
      const sub = await tx.salon_subscriptions.findFirst({ where: { salon_id: ctx.salonId, status: { in: ['trial', 'active', 'past_due'] } } });
      if (sub) {
        const [branches, staff] = await Promise.all([
          tx.branches.count({ where: { salon_id: ctx.salonId, is_active: true } }),
          tx.staff.count({ where: { salon_id: ctx.salonId, status: 'active' } }),
        ]);
        if (branches > plan.max_branches || staff > plan.max_staff) {
          throw AppError.unprocessable(ERROR_CODES.PLAN_LIMIT_REACHED, 'Current usage exceeds the limits of the selected plan', {
            branches, staff, max_branches: plan.max_branches, max_staff: plan.max_staff,
          });
        }
        const updated = await tx.salon_subscriptions.update({
          where: { id: sub.id },
          data: { plan_id: plan.id, plan_snapshot: planSnapshot(plan), cancel_at_period_end: false },
        });
        await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: 'subscription.plan_changed', entityType: 'salon_subscription', entityId: sub.id, before: { plan_id: sub.plan_id }, after: { plan_id: plan.id }, meta });
        return updated;
      }
      // expired/cancelled: start a new subscription awaiting payment (past_due until paid)
      const now = new Date();
      const created = await tx.salon_subscriptions.create({
        data: {
          salon_id: ctx.salonId, plan_id: plan.id, status: 'past_due', plan_snapshot: planSnapshot(plan),
          current_period_start: now, current_period_end: new Date(now.getTime() + 86_400_000),
        },
      });
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: 'subscription.created', entityType: 'salon_subscription', entityId: created.id, after: { plan_id: plan.id }, meta });
      return created;
    });
  }

  async cancel(ctx: TenantContext, input: CancelSubscriptionInput, meta: RequestMeta) {
    return this.db.run(ctx.db, async (tx) => {
      const sub = await tx.salon_subscriptions.findFirst({ where: { salon_id: ctx.salonId, status: { in: ['trial', 'active', 'past_due'] } } });
      if (!sub) throw AppError.notFound('Active subscription');
      const immediate = !input.at_period_end || sub.status === 'trial';
      const updated = await tx.salon_subscriptions.update({
        where: { id: sub.id },
        data: immediate
          ? { status: 'cancelled', cancelled_at: new Date(), ended_at: new Date() }
          : { cancel_at_period_end: true, cancelled_at: new Date() },
      });
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: 'subscription.cancelled', entityType: 'salon_subscription', entityId: sub.id, after: { immediate, reason: input.reason }, meta });
      return updated;
    });
  }

  async salonPayments(ctx: TenantContext) {
    return this.db.run(ctx.db, (tx) =>
      tx.platform_payments.findMany({ where: { salon_id: ctx.salonId }, orderBy: { paid_at: 'desc' }, take: 100 }),
    );
  }

  /** BR-S-5 job: expire trials/periods across all salons. */
  async expireDue(now = new Date()): Promise<number> {
    const rows = await this.db.global.$queryRaw<{ n: number }[]>`SELECT job_expire_subscriptions(${now}) AS n`;
    return Number(rows[0]?.n ?? 0);
  }
}
