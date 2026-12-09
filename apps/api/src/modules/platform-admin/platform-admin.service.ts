import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PlatformListQuery, RecordPlatformPaymentInput, UpdateSalonStatusInput, UpsertPlanInput } from '@barber/validation';
import { RequestMeta, UserPrincipal } from '../../common/auth-context';
import { AppError } from '../../common/errors/app-error';
import { Paginated } from '../../common/http/response.interceptor';
import { TenantDb } from '../../database/tenant-db.service';
import { AuditService } from '../audit/audit.service';
import { planSnapshot } from '../saas/subscription.service';

const addMonths = (d: Date, months: number) => {
  const r = new Date(d);
  r.setUTCMonth(r.getUTCMonth() + months);
  return r;
};

/**
 * Platform administration. Runs with app.platform_admin = on, which RLS only
 * honours for SaaS-level tables (salons, subscriptions, platform payments and
 * read-only counts of branches/staff). Salon business data stays invisible.
 */
@Injectable()
export class PlatformAdminService {
  constructor(private readonly db: TenantDb, private readonly audit: AuditService) {}

  private ctx(admin: UserPrincipal) {
    return { userId: admin.userId, platformAdmin: true };
  }

  overview(admin: UserPrincipal) {
    return this.db.run(this.ctx(admin), async (tx) => {
      const [salonsByStatus, subsByStatus, branches, staff, revenue30d] = await Promise.all([
        tx.salons.groupBy({ by: ['status'], _count: { _all: true } }),
        tx.salon_subscriptions.groupBy({ by: ['status'], _count: { _all: true } }),
        tx.branches.count({ where: { is_active: true } }),
        tx.staff.count({ where: { status: 'active' } }),
        tx.platform_payments.aggregate({
          where: { status: 'succeeded', paid_at: { gte: new Date(Date.now() - 30 * 86_400_000) } },
          _sum: { amount: true },
        }),
      ]);
      return {
        salons: Object.fromEntries(salonsByStatus.map((r) => [r.status, r._count._all])),
        subscriptions: Object.fromEntries(subsByStatus.map((r) => [r.status, r._count._all])),
        active_branches: branches,
        active_staff: staff,
        platform_revenue_30d: (revenue30d._sum.amount ?? new Prisma.Decimal(0)).toString(),
      };
    });
  }

  listSalons(admin: UserPrincipal, q: PlatformListQuery) {
    return this.db.run(this.ctx(admin), async (tx) => {
      const where: Prisma.salonsWhereInput = {
        ...(q.status ? { status: q.status as never } : {}),
        ...(q.search ? { OR: [{ name: { contains: q.search, mode: 'insensitive' } }, { slug: { contains: q.search } }] } : {}),
      };
      const [total, rows] = await Promise.all([
        tx.salons.count({ where }),
        tx.salons.findMany({
          where, orderBy: { created_at: 'desc' }, skip: (q.page - 1) * q.page_size, take: q.page_size,
          include: {
            salon_subscriptions: { orderBy: { created_at: 'desc' }, take: 1 },
            _count: { select: { branches: true, staff: true } },
            users: { select: { id: true, full_name: true, phone_normalized: true } },
          },
        }),
      ]);
      const items = rows.map(({ salon_subscriptions, _count, users, ...s }) => ({
        ...s, owner: users, subscription: salon_subscriptions[0] ?? null, branch_count: _count.branches, staff_count: _count.staff,
      }));
      return Paginated.of(items, total, q.page, q.page_size);
    });
  }

  updateSalonStatus(admin: UserPrincipal, salonId: string, input: UpdateSalonStatusInput, meta: RequestMeta) {
    return this.db.run(this.ctx(admin), async (tx) => {
      const before = await tx.salons.findUnique({ where: { id: salonId } });
      if (!before) throw AppError.notFound('Salon');
      const now = new Date();
      const updated = await tx.salons.update({
        where: { id: salonId },
        data: {
          status: input.status,
          suspended_at: input.status === 'suspended' ? now : null,
          suspension_reason: input.status === 'suspended' ? input.reason ?? null : null,
          closed_at: input.status === 'closed' ? now : null,
        },
      });
      await this.audit.platform(tx, { actorUserId: admin.userId, action: `salon.status.${input.status}`, targetSalonId: salonId, entityType: 'salon', entityId: salonId, details: { from: before.status, reason: input.reason }, ip: meta.ip });
      return updated;
    });
  }

  listPlans() {
    return this.db.global.subscription_plans.findMany({ orderBy: { sort_order: 'asc' } });
  }

  async upsertPlan(admin: UserPrincipal, input: UpsertPlanInput, meta: RequestMeta) {
    return this.db.run(this.ctx(admin), async (tx) => {
      const data = { ...input, price_monthly: new Prisma.Decimal(input.price_monthly) };
      const plan = await tx.subscription_plans.upsert({ where: { code: input.code }, create: data, update: data });
      await this.audit.platform(tx, { actorUserId: admin.userId, action: 'plan.upserted', entityType: 'subscription_plan', entityId: plan.id, details: input, ip: meta.ip });
      return plan;
    });
  }

  listSubscriptions(admin: UserPrincipal, q: PlatformListQuery) {
    return this.db.run(this.ctx(admin), async (tx) => {
      const where: Prisma.salon_subscriptionsWhereInput = q.status ? { status: q.status as never } : {};
      const [total, items] = await Promise.all([
        tx.salon_subscriptions.count({ where }),
        tx.salon_subscriptions.findMany({
          where, orderBy: { created_at: 'desc' }, skip: (q.page - 1) * q.page_size, take: q.page_size,
          include: { salons: { select: { id: true, name: true, status: true } } },
        }),
      ]);
      return Paginated.of(items, total, q.page, q.page_size);
    });
  }

  /**
   * Records a manual payment (bank transfer, wallet, cash) and activates /
   * extends the salon's subscription by `months`.
   */
  recordPayment(admin: UserPrincipal, input: RecordPlatformPaymentInput, meta: RequestMeta) {
    return this.db.run(this.ctx(admin), async (tx) => {
      const salon = await tx.salons.findUnique({ where: { id: input.salon_id } });
      if (!salon) throw AppError.notFound('Salon');
      const now = new Date();
      let sub = await tx.salon_subscriptions.findFirst({ where: { salon_id: salon.id, status: { in: ['trial', 'active', 'past_due'] } } });
      if (!sub) {
        const last = await tx.salon_subscriptions.findFirst({ where: { salon_id: salon.id }, orderBy: { created_at: 'desc' }, include: { subscription_plans: true } });
        if (!last) throw AppError.notFound('Subscription');
        sub = await tx.salon_subscriptions.create({
          data: {
            salon_id: salon.id, plan_id: last.plan_id, status: 'past_due', plan_snapshot: planSnapshot(last.subscription_plans),
            current_period_start: now, current_period_end: addMinutesSafe(now),
          },
        });
      }
      const start = sub.status === 'active' && sub.current_period_end > now ? sub.current_period_end : now;
      const end = addMonths(start, input.months);
      const periodStart = sub.status === 'active' ? sub.current_period_start : now;
      const updated = await tx.salon_subscriptions.update({
        where: { id: sub.id },
        data: { status: 'active', current_period_start: periodStart, current_period_end: end, trial_ends_at: sub.status === 'trial' ? sub.trial_ends_at : sub.trial_ends_at, cancel_at_period_end: false },
      });
      const payment = await tx.platform_payments.create({
        data: {
          salon_id: salon.id, subscription_id: sub.id, amount: new Prisma.Decimal(input.amount), method: input.method,
          reference: input.reference ?? null, notes: input.notes ?? null, period_start: start, period_end: end,
          recorded_by_user_id: admin.userId,
        },
      });
      await this.audit.platform(tx, { actorUserId: admin.userId, action: 'platform_payment.recorded', targetSalonId: salon.id, entityType: 'platform_payment', entityId: payment.id, details: { amount: input.amount, months: input.months }, ip: meta.ip });
      return { payment, subscription: updated };
    });
  }

  listPayments(admin: UserPrincipal, q: PlatformListQuery) {
    return this.db.run(this.ctx(admin), async (tx) => {
      const where: Prisma.platform_paymentsWhereInput = {
        ...(q.from || q.to ? { paid_at: { ...(q.from ? { gte: new Date(q.from) } : {}), ...(q.to ? { lt: new Date(q.to) } : {}) } } : {}),
      };
      const [total, items] = await Promise.all([
        tx.platform_payments.count({ where }),
        tx.platform_payments.findMany({ where, orderBy: { paid_at: 'desc' }, skip: (q.page - 1) * q.page_size, take: q.page_size, include: { salons: { select: { name: true } } } }),
      ]);
      return Paginated.of(items, total, q.page, q.page_size);
    });
  }

  async listPlatformUsers() {
    const rows = await this.db.global.users.findMany({
      where: { platform_role_id: { not: null } },
      select: { id: true, full_name: true, phone_normalized: true, email: true, status: true, last_login_at: true, created_at: true },
      orderBy: { created_at: 'asc' },
    });
    return rows;
  }

  async auditLogs(q: PlatformListQuery) {
    const [total, items] = await Promise.all([
      this.db.global.platform_audit_logs.count(),
      this.db.global.platform_audit_logs.findMany({ orderBy: { created_at: 'desc' }, skip: (q.page - 1) * q.page_size, take: q.page_size }),
    ]);
    return Paginated.of(items, total, q.page, q.page_size);
  }
}

function addMinutesSafe(d: Date): Date {
  return new Date(d.getTime() + 60_000);
}
