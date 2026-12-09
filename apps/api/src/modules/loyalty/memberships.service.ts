import { Injectable } from '@nestjs/common';
import { Prisma, invoices } from '@prisma/client';
import { ERROR_CODES } from '@barber/shared-types';
import { CreateMembershipPlanInput, UseMembershipInput } from '@barber/validation';
import { CustomerContext, RequestMeta, TenantContext } from '../../common/auth-context';
import { AppError } from '../../common/errors/app-error';
import { TenantDb, Tx } from '../../database/tenant-db.service';
import { AuditService } from '../audit/audit.service';
import { D } from '../pos/money';

interface PlanSnapshot {
  plan_id: string; name_ar: string; name_en: string | null; price: string; duration_days: number;
  items: { service_id: string; quantity: number | null }[];
}

/**
 * Memberships are sold through the POS (an invoice line of type "membership") and
 * become active when that invoice is paid. Usage is an append-only ledger checked
 * against the plan snapshot under a row lock (BR-L-6).
 */
@Injectable()
export class MembershipsService {
  constructor(private readonly db: TenantDb, private readonly audit: AuditService) {}

  plans(ctx: { salonId: string; db: TenantContext['db'] }, activeOnly = false) {
    return this.db.run(ctx.db, (tx) =>
      tx.membership_plans.findMany({
        where: { salon_id: ctx.salonId, ...(activeOnly ? { is_active: true } : {}) },
        include: { membership_plan_items: { select: { service_id: true, quantity: true } } },
        orderBy: { created_at: 'asc' },
      }),
    );
  }

  createPlan(ctx: TenantContext, input: CreateMembershipPlanInput, meta: RequestMeta) {
    return this.db.run(ctx.db, async (tx) => {
      const ids = input.items.map((i) => i.service_id);
      if (new Set(ids).size !== ids.length) throw AppError.badRequest('Duplicate services in plan');
      const found = await tx.services.count({ where: { salon_id: ctx.salonId, id: { in: ids } } });
      if (found !== ids.length) throw AppError.notFound('Service');
      const plan = await tx.membership_plans.create({
        data: {
          salon_id: ctx.salonId, name_ar: input.name_ar, name_en: input.name_en ?? null, description: input.description ?? null,
          price: D(input.price), billing_type: input.billing_type, duration_days: input.duration_days,
        },
      });
      await tx.membership_plan_items.createMany({ data: input.items.map((i) => ({ salon_id: ctx.salonId, plan_id: plan.id, service_id: i.service_id, quantity: i.quantity })) });
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: 'membership_plan.create', entityType: 'membership_plan', entityId: plan.id, after: { ...plan, items: input.items }, meta });
      return tx.membership_plans.findUniqueOrThrow({ where: { id: plan.id }, include: { membership_plan_items: { select: { service_id: true, quantity: true } } } });
    });
  }

  setPlanActive(ctx: TenantContext, id: string, isActive: boolean) {
    return this.db.run(ctx.db, async (tx) => {
      const p = await tx.membership_plans.findFirst({ where: { id, salon_id: ctx.salonId } });
      if (!p) throw AppError.notFound('Membership plan');
      return tx.membership_plans.update({ where: { id }, data: { is_active: isActive } });
    });
  }

  /** Invoice hook: activates one membership per membership line of a paid invoice (idempotent). */
  async activateForInvoice(tx: Tx, invoice: invoices): Promise<void> {
    const lines = await tx.invoice_items.findMany({ where: { invoice_id: invoice.id, item_type: 'membership' } });
    if (!lines.length || !invoice.customer_id) return;
    const existing = await tx.customer_memberships.count({ where: { invoice_id: invoice.id } });
    if (existing) return;
    for (const line of lines) {
      const plan = await tx.membership_plans.findUniqueOrThrow({ where: { id: line.membership_plan_id! }, include: { membership_plan_items: true } });
      const snapshot: PlanSnapshot = {
        plan_id: plan.id, name_ar: plan.name_ar, name_en: plan.name_en, price: plan.price.toFixed(2), duration_days: plan.duration_days,
        items: plan.membership_plan_items.map((i) => ({ service_id: i.service_id, quantity: i.quantity })),
      };
      const qty = Math.max(1, Math.round(Number(line.quantity)));
      const start = new Date();
      await tx.customer_memberships.create({
        data: {
          salon_id: invoice.salon_id, customer_id: invoice.customer_id, plan_id: plan.id, status: 'active',
          plan_snapshot: snapshot as unknown as Prisma.InputJsonValue, price_paid: line.line_total,
          starts_at: start, ends_at: new Date(start.getTime() + plan.duration_days * qty * 86_400_000), invoice_id: invoice.id,
          created_by_user_id: invoice.issued_by_user_id,
        },
      });
    }
  }

  private async withUsage(tx: Tx, membershipId: string) {
    const m = await tx.customer_memberships.findUniqueOrThrow({ where: { id: membershipId } });
    const used = await tx.membership_usage.groupBy({ by: ['service_id'], where: { customer_membership_id: membershipId }, _sum: { quantity: true } });
    const usedBy = new Map(used.map((u) => [u.service_id, u._sum.quantity ?? 0]));
    const snap = m.plan_snapshot as unknown as PlanSnapshot;
    return {
      ...m,
      is_current: m.status === 'active' && m.starts_at <= new Date() && m.ends_at > new Date(),
      entitlements: snap.items.map((i) => ({
        service_id: i.service_id, quantity: i.quantity, used: usedBy.get(i.service_id) ?? 0,
        remaining: i.quantity === null ? null : Math.max(0, i.quantity - (usedBy.get(i.service_id) ?? 0)),
      })),
    };
  }

  customerMemberships(ctx: { salonId: string; db: TenantContext['db'] }, customerId: string) {
    return this.db.run(ctx.db, async (tx) => {
      const rows = await tx.customer_memberships.findMany({ where: { salon_id: ctx.salonId, customer_id: customerId }, orderBy: { created_at: 'desc' }, select: { id: true } });
      return Promise.all(rows.map((r) => this.withUsage(tx, r.id)));
    });
  }

  forCustomer(ctx: CustomerContext) {
    return this.customerMemberships(ctx, ctx.customerId);
  }

  use(ctx: TenantContext, id: string, input: UseMembershipInput, meta: RequestMeta) {
    return this.db.run(ctx.db, async (tx) => {
      if (input.idempotency_key) {
        const prior = await tx.membership_usage.findFirst({ where: { salon_id: ctx.salonId, idempotency_key: input.idempotency_key } });
        if (prior) {
          if (prior.customer_membership_id !== id || prior.service_id !== input.service_id) throw AppError.conflict(ERROR_CODES.IDEMPOTENCY_CONFLICT, 'Idempotency key reused with different parameters');
          return this.withUsage(tx, id);
        }
      }
      const m0 = await tx.customer_memberships.findFirst({ where: { id, salon_id: ctx.salonId } });
      if (!m0) throw AppError.notFound('Membership');
      await tx.$queryRaw`SELECT id::text FROM customer_memberships WHERE id = ${id}::uuid FOR UPDATE`;
      const m = await this.withUsage(tx, id);
      if (!m.is_current) throw AppError.unprocessable(ERROR_CODES.MEMBERSHIP_LIMIT_REACHED, 'The membership is not active');
      const ent = m.entitlements.find((e) => e.service_id === input.service_id);
      if (!ent) throw AppError.unprocessable(ERROR_CODES.SERVICE_NOT_PROVIDED, 'The membership does not include this service');
      if (ent.remaining !== null && ent.remaining < input.quantity) {
        throw AppError.unprocessable(ERROR_CODES.MEMBERSHIP_LIMIT_REACHED, 'The membership usage limit for this service has been reached', { remaining: ent.remaining });
      }
      if (input.appointment_id) {
        const a = await tx.appointments.findFirst({ where: { id: input.appointment_id, salon_id: ctx.salonId, customer_id: m.customer_id } });
        if (!a) throw AppError.notFound('Appointment');
      }
      await tx.membership_usage.create({
        data: {
          salon_id: ctx.salonId, customer_membership_id: id, service_id: input.service_id, quantity: input.quantity,
          appointment_id: input.appointment_id ?? null, idempotency_key: input.idempotency_key ?? null, recorded_by_user_id: ctx.userId,
        },
      });
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: 'membership.use', entityType: 'customer_membership', entityId: id, after: input, meta });
      return this.withUsage(tx, id);
    });
  }

  cancel(ctx: TenantContext, id: string, meta: RequestMeta) {
    return this.db.run(ctx.db, async (tx) => {
      const m = await tx.customer_memberships.findFirst({ where: { id, salon_id: ctx.salonId } });
      if (!m) throw AppError.notFound('Membership');
      if (m.status !== 'active') throw AppError.unprocessable(ERROR_CODES.INVALID_STATUS_TRANSITION, `Membership is ${m.status}`);
      const updated = await tx.customer_memberships.update({ where: { id }, data: { status: 'cancelled', cancelled_at: new Date() } });
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: 'membership.cancel', entityType: 'customer_membership', entityId: id, before: m, after: updated, meta });
      return updated;
    });
  }
}
