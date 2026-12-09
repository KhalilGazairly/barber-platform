import { Injectable } from '@nestjs/common';
import { Prisma, invoices, refunds } from '@prisma/client';
import { ERROR_CODES } from '@barber/shared-types';
import { CommissionQuery, CreateCommissionRuleInput, CreatePayoutInput, EndCommissionRuleInput } from '@barber/validation';
import { RequestMeta, TenantContext } from '../../common/auth-context';
import { AppError } from '../../common/errors/app-error';
import { addDays, localDate, zonedMinutesToUtc } from '../../common/utils/time';
import { TenantDb, Tx, advisoryXactLock } from '../../database/tenant-db.service';
import { AuditService } from '../audit/audit.service';
import { D, ZERO, r2, sum } from '../pos/money';
import { commissionFor, pickRule } from './commission.engine';

const dateOnly = (s: string) => new Date(`${s}T00:00:00Z`);
const TZ = 'Africa/Cairo';

/**
 * Decision #5: configurable commissions. Earnings are generated once per invoice
 * item when the invoice becomes paid (D11), with a full rule snapshot; refunds
 * create proportional reversals. Ledger rows are immutable.
 */
@Injectable()
export class CommissionsService {
  constructor(private readonly db: TenantDb, private readonly audit: AuditService) {}

  /* --------------------------------------------------------------- rules */

  listRules(ctx: TenantContext, q: { staff_id?: string; active?: boolean }) {
    return this.db.run(ctx.db, (tx) =>
      tx.commission_rules.findMany({
        where: { salon_id: ctx.salonId, ...(q.staff_id ? { staff_id: q.staff_id } : {}), ...(q.active !== undefined ? { is_active: q.active } : {}) },
        orderBy: [{ effective_from: 'desc' }, { created_at: 'desc' }],
      }),
    );
  }

  createRule(ctx: TenantContext, input: CreateCommissionRuleInput, meta: RequestMeta) {
    return this.db.run(ctx.db, async (tx) => {
      if (input.staff_id && !(await tx.staff.findFirst({ where: { id: input.staff_id, salon_id: ctx.salonId } }))) throw AppError.notFound('Staff');
      if (input.service_id && !(await tx.services.findFirst({ where: { id: input.service_id, salon_id: ctx.salonId } }))) throw AppError.notFound('Service');
      const rule = await tx.commission_rules.create({
        data: {
          salon_id: ctx.salonId, staff_id: input.staff_id ?? null, service_id: input.service_id ?? null,
          calculation_type: input.calculation_type, calculation_basis: input.calculation_basis, value: D(input.value),
          effective_from: dateOnly(input.effective_from), effective_to: input.effective_to ? dateOnly(input.effective_to) : null,
          created_by_user_id: ctx.userId,
        },
      });
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: 'commission_rule.create', entityType: 'commission_rule', entityId: rule.id, after: rule, meta });
      return rule;
    });
  }

  /** Rules are never edited in place (history matters): they are ended or deactivated. */
  updateRule(ctx: TenantContext, id: string, input: EndCommissionRuleInput, meta: RequestMeta) {
    return this.db.run(ctx.db, async (tx) => {
      const rule = await tx.commission_rules.findFirst({ where: { id, salon_id: ctx.salonId } });
      if (!rule) throw AppError.notFound('Commission rule');
      if (input.effective_to && dateOnly(input.effective_to) < rule.effective_from) throw AppError.badRequest('effective_to is before effective_from');
      const updated = await tx.commission_rules.update({
        where: { id },
        data: { effective_to: input.effective_to ? dateOnly(input.effective_to) : undefined, is_active: input.is_active ?? undefined },
      });
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: 'commission_rule.update', entityType: 'commission_rule', entityId: id, before: rule, after: updated, meta });
      return updated;
    });
  }

  /* ---------------------------------------------------------- generation */

  /** Called inside the payment transaction when an invoice becomes fully paid. Idempotent (BR-M-3). */
  async generateForInvoice(tx: Tx, invoice: invoices): Promise<void> {
    const items = await tx.invoice_items.findMany({ where: { invoice_id: invoice.id, staff_id: { not: null }, item_type: 'service' } });
    if (!items.length) return;
    const branch = await tx.branches.findUniqueOrThrow({ where: { id: invoice.branch_id }, select: { timezone: true } });
    const date = localDate(invoice.issued_at ?? new Date(), branch.timezone);
    const rules = await tx.commission_rules.findMany({ where: { salon_id: invoice.salon_id, is_active: true } });
    for (const item of items) {
      const rule = pickRule(rules, item.staff_id!, item.service_id, date);
      if (!rule) continue;
      const { base, amount } = commissionFor(rule, { ...item, prices_include_tax: invoice.prices_include_tax });
      await tx.$executeRaw`
        INSERT INTO commission_transactions
          (salon_id, branch_id, staff_id, invoice_id, invoice_item_id, type, rule_id, rule_snapshot,
           calculation_type, calculation_basis, rate_value, base_amount, amount)
        VALUES (${invoice.salon_id}::uuid, ${invoice.branch_id}::uuid, ${item.staff_id}::uuid, ${invoice.id}::uuid, ${item.id}::uuid,
                'earning', ${rule.id}::uuid, ${JSON.stringify({ ...rule, scope: scopeOf(rule), evaluated_on: date })}::jsonb,
                ${rule.calculation_type}::commission_calc_type, ${rule.calculation_basis}::commission_calc_basis,
                ${rule.value}, ${base}, ${amount})
        ON CONFLICT DO NOTHING`;
    }
  }

  /**
   * Proportional reversal for a refund (BR-M-5). The last refund that brings the
   * invoice to fully refunded reverses whatever remains, so totals net to zero.
   */
  async reverseForRefund(tx: Tx, invoice: invoices, refund: refunds): Promise<void> {
    const earnings = await tx.commission_transactions.findMany({ where: { invoice_id: invoice.id, type: 'earning' } });
    if (!earnings.length) return;
    const reversed = await tx.commission_transactions.groupBy({
      by: ['invoice_item_id'], where: { invoice_id: invoice.id, type: 'reversal' }, _sum: { amount: true },
    });
    const done = new Map(reversed.map((r) => [r.invoice_item_id, r._sum.amount ?? ZERO]));
    const fullyRefunded = D(invoice.amount_refunded).equals(invoice.amount_paid);
    const ratio = D(refund.amount).dividedBy(invoice.total);
    for (const e of earnings) {
      const remaining = D(e.amount).plus(done.get(e.invoice_item_id) ?? ZERO); // reversals are negative
      if (remaining.lessThanOrEqualTo(0)) continue;
      let rev = fullyRefunded ? remaining : r2(D(e.amount).times(ratio));
      if (rev.greaterThan(remaining)) rev = remaining;
      if (rev.isZero()) continue;
      await tx.$executeRaw`
        INSERT INTO commission_transactions
          (salon_id, branch_id, staff_id, invoice_id, invoice_item_id, refund_id, type, rule_id, rule_snapshot,
           calculation_type, calculation_basis, rate_value, base_amount, amount)
        VALUES (${e.salon_id}::uuid, ${e.branch_id}::uuid, ${e.staff_id}::uuid, ${e.invoice_id}::uuid, ${e.invoice_item_id}::uuid,
                ${refund.id}::uuid, 'reversal', ${e.rule_id}::uuid, ${JSON.stringify(e.rule_snapshot)}::jsonb,
                ${e.calculation_type}::commission_calc_type, ${e.calculation_basis}::commission_calc_basis,
                ${e.rate_value}, ${e.base_amount}, ${rev.negated()})
        ON CONFLICT DO NOTHING`;
    }
  }

  /* -------------------------------------------------------------- reading */

  private period(q: CommissionQuery) {
    return { from: zonedMinutesToUtc(q.from, 0, TZ), to: zonedMinutesToUtc(addDays(q.to, 1), 0, TZ) };
  }

  staffCommissions(ctx: TenantContext, staffId: string, q: CommissionQuery) {
    if (!ctx.has('commissions.read') && !(ctx.has('commissions.read_own') && ctx.staffId === staffId)) {
      throw AppError.forbidden('You can only view your own commissions');
    }
    return this.db.run(ctx.db, async (tx) => {
      const staff = await tx.staff.findFirst({ where: { id: staffId, salon_id: ctx.salonId, ...(ctx.branchId ? { branch_id: ctx.branchId } : {}) }, select: { id: true, display_name: true } });
      if (!staff) throw AppError.notFound('Staff');
      const { from, to } = this.period(q);
      const txns = await tx.commission_transactions.findMany({
        where: { staff_id: staffId, earned_at: { gte: from, lt: to } },
        include: {
          commission_payout_items: { where: { is_voided: false }, select: { payout_id: true } },
          invoices: { select: { invoice_number: true } },
          invoice_items: { select: { description_ar: true, description_en: true } },
        },
        orderBy: { earned_at: 'asc' },
      });
      const earned = sum(txns.filter((t) => t.type === 'earning').map((t) => D(t.amount)));
      const reversed = sum(txns.filter((t) => t.type === 'reversal').map((t) => D(t.amount)));
      const paid = sum(txns.filter((t) => t.commission_payout_items.length).map((t) => D(t.amount)));
      const net = earned.plus(reversed);
      return {
        staff, period: q,
        totals: { earned: earned.toFixed(2), reversed: reversed.toFixed(2), net: net.toFixed(2), paid_out: paid.toFixed(2), unpaid: net.minus(paid).toFixed(2) },
        transactions: txns.map(({ commission_payout_items, invoices, invoice_items, ...t }) => ({
          ...t, payout_id: commission_payout_items[0]?.payout_id ?? null, invoice_number: invoices.invoice_number,
          description_ar: invoice_items.description_ar, description_en: invoice_items.description_en,
        })),
      };
    });
  }

  /** Per-barber totals for a period: what the payouts screen lists. Branch-limited members see their branch. */
  summary(ctx: TenantContext, q: CommissionQuery) {
    const { from, to } = this.period(q);
    return this.db.run(ctx.db, async (tx) => {
      const rows = await tx.$queryRaw<{ staff_id: string; earned: Prisma.Decimal; reversed: Prisma.Decimal; paid: Prisma.Decimal; items: bigint }[]>`
        SELECT t.staff_id,
               COALESCE(SUM(t.amount) FILTER (WHERE t.type = 'earning'), 0)  AS earned,
               COALESCE(SUM(t.amount) FILTER (WHERE t.type = 'reversal'), 0) AS reversed,
               COALESCE(SUM(t.amount) FILTER (WHERE EXISTS (
                 SELECT 1 FROM commission_payout_items pi WHERE pi.commission_transaction_id = t.id AND NOT pi.is_voided)), 0) AS paid,
               COUNT(*) FILTER (WHERE t.type = 'earning') AS items
          FROM commission_transactions t
         WHERE t.salon_id = ${ctx.salonId}::uuid AND t.earned_at >= ${from} AND t.earned_at < ${to}
           AND (${ctx.branchId}::uuid IS NULL OR t.branch_id = ${ctx.branchId}::uuid)
         GROUP BY t.staff_id`;
      const staff = await tx.staff.findMany({
        where: { salon_id: ctx.salonId, ...(ctx.branchId ? { branch_id: ctx.branchId } : {}), OR: [{ status: { not: 'terminated' } }, { id: { in: rows.map((r) => r.staff_id) } }] },
        select: { id: true, display_name: true, photo_url: true, status: true, branch_id: true },
        orderBy: { display_name: 'asc' },
      });
      const byId = new Map(rows.map((r) => [r.staff_id, r]));
      const out = staff.map((s) => {
        const r = byId.get(s.id);
        const earned = D(r?.earned ?? 0), reversed = D(r?.reversed ?? 0), paid = D(r?.paid ?? 0);
        const net = earned.plus(reversed);
        return {
          staff: s, services: Number(r?.items ?? 0),
          totals: { earned: earned.toFixed(2), reversed: reversed.toFixed(2), net: net.toFixed(2), paid_out: paid.toFixed(2), unpaid: net.minus(paid).toFixed(2) },
        };
      });
      const total = (k: 'net' | 'paid_out' | 'unpaid') => sum(out.map((o) => D(o.totals[k]))).toFixed(2);
      return { period: q, staff: out, totals: { net: total('net'), paid_out: total('paid_out'), unpaid: total('unpaid') } };
    });
  }

  /* -------------------------------------------------------------- payouts */

  createPayout(ctx: TenantContext, input: CreatePayoutInput, meta: RequestMeta) {
    return this.db.run(ctx.db, async (tx) => {
      if (input.idempotency_key) {
        const prior = await tx.commission_payouts.findFirst({ where: { salon_id: ctx.salonId, idempotency_key: input.idempotency_key }, include: { commission_payout_items: true } });
        if (prior) {
          if (prior.staff_id !== input.staff_id) throw AppError.conflict(ERROR_CODES.IDEMPOTENCY_CONFLICT, 'Idempotency key reused with different parameters');
          return prior;
        }
      }
      const staff = await tx.staff.findFirst({ where: { id: input.staff_id, salon_id: ctx.salonId, ...(ctx.branchId ? { branch_id: ctx.branchId } : {}) } });
      if (!staff) throw AppError.notFound('Staff');
      if (input.period_end < input.period_start) throw AppError.badRequest('period_end is before period_start');
      await advisoryXactLock(tx, 'commission-payout', staff.id);
      const { from, to } = this.period({ from: input.period_start, to: input.period_end });
      const open = await tx.commission_transactions.findMany({
        where: { staff_id: staff.id, earned_at: { gte: from, lt: to }, commission_payout_items: { none: { is_voided: false } } },
      });
      const total = sum(open.map((t) => D(t.amount)));
      if (!open.length || total.lessThanOrEqualTo(0)) {
        throw AppError.unprocessable(ERROR_CODES.VALIDATION_FAILED, 'There is no unpaid commission for this period');
      }
      const payout = await tx.commission_payouts.create({
        data: {
          salon_id: ctx.salonId, staff_id: staff.id, period_start: dateOnly(input.period_start), period_end: dateOnly(input.period_end),
          total_amount: total, status: 'paid', method: input.method, reference: input.reference ?? null, notes: input.notes ?? null,
          idempotency_key: input.idempotency_key ?? null, paid_at: new Date(), created_by_user_id: ctx.userId,
        },
      });
      await tx.commission_payout_items.createMany({
        data: open.map((t) => ({ salon_id: ctx.salonId, payout_id: payout.id, commission_transaction_id: t.id, amount: t.amount })),
      });
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: 'commission_payout.create', entityType: 'commission_payout', entityId: payout.id, after: { ...payout, items: open.length }, meta });
      return tx.commission_payouts.findUniqueOrThrow({ where: { id: payout.id }, include: { commission_payout_items: true } });
    });
  }

  listPayouts(ctx: TenantContext, staffId?: string) {
    if (!ctx.has('commissions.read') && !(ctx.has('commissions.read_own') && staffId && ctx.staffId === staffId)) {
      throw AppError.forbidden('You can only view your own payouts');
    }
    return this.db.run(ctx.db, (tx) =>
      tx.commission_payouts.findMany({ where: { salon_id: ctx.salonId, ...(staffId ? { staff_id: staffId } : {}), ...(ctx.branchId ? { staff: { branch_id: ctx.branchId } } : {}) }, orderBy: { created_at: 'desc' }, take: 200 }),
    );
  }

  voidPayout(ctx: TenantContext, id: string, reason: string, meta: RequestMeta) {
    return this.db.run(ctx.db, async (tx) => {
      const p = await tx.commission_payouts.findFirst({ where: { id, salon_id: ctx.salonId, ...(ctx.branchId ? { staff: { branch_id: ctx.branchId } } : {}) } });
      if (!p) throw AppError.notFound('Payout');
      if (p.status === 'voided') throw AppError.unprocessable(ERROR_CODES.INVALID_STATUS_TRANSITION, 'Payout is already voided');
      const updated = await tx.commission_payouts.update({ where: { id }, data: { status: 'voided', voided_at: new Date(), void_reason: reason } });
      await tx.commission_payout_items.updateMany({ where: { payout_id: id }, data: { is_voided: true } });
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: 'commission_payout.void', entityType: 'commission_payout', entityId: id, before: p, after: updated, meta });
      return updated;
    });
  }
}

function scopeOf(r: { staff_id: string | null; service_id: string | null }) {
  if (r.staff_id && r.service_id) return 'staff_service';
  if (r.staff_id) return 'staff';
  if (r.service_id) return 'service';
  return 'salon';
}

export type { Prisma };
