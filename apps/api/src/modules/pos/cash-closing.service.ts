import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PLATFORM_DEFAULTS } from '@barber/configuration';
import { ERROR_CODES } from '@barber/shared-types';
import { CashCloseInput, CashClosingsQuery, CashDayQuery } from '@barber/validation';
import { RequestMeta, TenantContext } from '../../common/auth-context';
import { AppError } from '../../common/errors/app-error';
import { addDays, localDate, zonedMinutesToUtc } from '../../common/utils/time';
import { TenantDb, Tx, advisoryXactLock } from '../../database/tenant-db.service';
import { AuditService } from '../audit/audit.service';
import { assertBranchAccess } from '../branches/branches.service';
import { D } from './money';

const TZ = PLATFORM_DEFAULTS.timezone;
const SOLD = Prisma.sql`('issued','partially_paid','paid','partially_refunded','refunded')`;
const dateOnly = (s: string) => new Date(`${s}T00:00:00Z`);
const ymd = (d: Date) => d.toISOString().slice(0, 10);
const m2 = (v: unknown) => D(String(v ?? 0)).toFixed(2);
type Row = Record<string, unknown>;

export interface DayFigures {
  opening_float: string; cash_in: string; cash_refunds: string; cash_expenses: string; cash_payouts: string; expected_cash: string;
  collected: Record<string, string>; refunds: Record<string, string>;
  sales: { invoices: number; total: string };
  open_invoices: { count: number; balance_due: string };
  drafts: number;
}

/**
 * Day close (cash drawer reconciliation) per branch and Cairo business day.
 * expected = opening float (the previous closing's kept float) + cash payments
 *            − cash refunds − cash expenses − cash commission payouts.
 * A closing stores the figures as a snapshot; payments taken later that day
 * show up as `changed_since_close` on the preview. Closings are voided, never deleted.
 */
@Injectable()
export class CashClosingService {
  constructor(private readonly db: TenantDb, private readonly audit: AuditService) {}

  /** Branch members are pinned to their branch; salon-wide users name one, or the salon's only branch is used. */
  private async branchFor(tx: Tx, ctx: TenantContext, requested?: string): Promise<string> {
    if (requested) assertBranchAccess(ctx, requested);
    const id = ctx.branchId ?? requested;
    if (id) {
      const b = await tx.branches.findFirst({ where: { id, salon_id: ctx.salonId }, select: { id: true } });
      if (!b) throw AppError.notFound('Branch');
      return b.id;
    }
    const all = await tx.branches.findMany({ where: { salon_id: ctx.salonId, is_active: true }, select: { id: true }, take: 2 });
    if (all.length !== 1) throw AppError.badRequest('branch_id is required');
    return all[0].id;
  }

  private async figures(tx: Tx, ctx: TenantContext, branchId: string, date: string): Promise<DayFigures> {
    const start = zonedMinutesToUtc(date, 0, TZ);
    const end = zonedMinutesToUtc(addDays(date, 1), 0, TZ);
    const prev = await tx.cash_closings.findFirst({
      where: { salon_id: ctx.salonId, branch_id: branchId, voided_at: null, business_date: { lt: dateOnly(date) } },
      orderBy: { business_date: 'desc' }, select: { float_kept: true },
    });
    const collected = await tx.$queryRaw<Row[]>`
      SELECT p.method::text AS method, sum(p.amount)::text AS amount FROM payments p
       WHERE p.branch_id = ${branchId}::uuid AND p.received_at >= ${start} AND p.received_at < ${end} GROUP BY p.method`;
    const refunds = await tx.$queryRaw<Row[]>`
      SELECT r.method::text AS method, sum(r.amount)::text AS amount FROM refunds r
       WHERE r.branch_id = ${branchId}::uuid AND r.refunded_at >= ${start} AND r.refunded_at < ${end} GROUP BY r.method`;
    const [exp] = await tx.$queryRaw<Row[]>`
      SELECT coalesce(sum(x.amount),0)::text AS amount FROM expenses x
       WHERE x.branch_id = ${branchId}::uuid AND x.voided_at IS NULL AND x.payment_method = 'cash' AND x.expense_date = ${date}::date`;
    const [pay] = await tx.$queryRaw<Row[]>`
      SELECT coalesce(sum(cp.total_amount),0)::text AS amount FROM commission_payouts cp JOIN staff s ON s.id = cp.staff_id
       WHERE s.branch_id = ${branchId}::uuid AND cp.status = 'paid' AND cp.method = 'cash' AND cp.paid_at >= ${start} AND cp.paid_at < ${end}`;
    const [sales] = await tx.$queryRaw<Row[]>`
      SELECT count(*)::int AS n, coalesce(sum(i.total),0)::text AS total FROM invoices i
       WHERE i.branch_id = ${branchId}::uuid AND i.status IN ${SOLD} AND i.issued_at >= ${start} AND i.issued_at < ${end}`;
    const [open] = await tx.$queryRaw<Row[]>`
      SELECT count(*)::int AS n, coalesce(sum(i.total - i.amount_paid),0)::text AS due FROM invoices i
       WHERE i.branch_id = ${branchId}::uuid AND i.status IN ('issued','partially_paid') AND i.issued_at < ${end}`;
    const [drafts] = await tx.$queryRaw<Row[]>`
      SELECT count(*)::int AS n FROM invoices i WHERE i.branch_id = ${branchId}::uuid AND i.status = 'draft' AND i.created_at < ${end}`;

    const byMethod = (rows: Row[]) => Object.fromEntries(rows.map((r) => [String(r.method), m2(r.amount)]));
    const c = byMethod(collected);
    const r = byMethod(refunds);
    const opening = D(prev?.float_kept ?? 0);
    const cashIn = D(c.cash ?? 0);
    const cashRefunds = D(r.cash ?? 0);
    const cashExpenses = D(String(exp.amount));
    const cashPayouts = D(String(pay.amount));
    return {
      opening_float: opening.toFixed(2), cash_in: cashIn.toFixed(2), cash_refunds: cashRefunds.toFixed(2),
      cash_expenses: cashExpenses.toFixed(2), cash_payouts: cashPayouts.toFixed(2),
      expected_cash: opening.plus(cashIn).minus(cashRefunds).minus(cashExpenses).minus(cashPayouts).toFixed(2),
      collected: c, refunds: r,
      sales: { invoices: Number(sales.n), total: m2(sales.total) },
      open_invoices: { count: Number(open.n), balance_due: m2(open.due) },
      drafts: Number(drafts.n),
    };
  }

  private live(tx: Tx, ctx: TenantContext, branchId: string, date: string) {
    return tx.cash_closings.findFirst({
      where: { salon_id: ctx.salonId, branch_id: branchId, business_date: dateOnly(date), voided_at: null },
      include: { closed_by: { select: { full_name: true } } },
    });
  }

  private view<T extends { business_date: Date; closed_by?: { full_name: string } | null }>(c: T) {
    const { closed_by, ...rest } = c;
    return { ...rest, business_date: ymd(c.business_date), closed_by_name: closed_by?.full_name ?? null };
  }

  /** Live figures for a day, with the closing if the day is already closed. */
  preview(ctx: TenantContext, q: CashDayQuery) {
    return this.db.run(ctx.db, async (tx) => {
      const branchId = await this.branchFor(tx, ctx, q.branch_id);
      const date = q.date ?? localDate(new Date(), TZ);
      const f = await this.figures(tx, ctx, branchId, date);
      const closing = await this.live(tx, ctx, branchId, date);
      if (closing) {
        // The opening float is fixed when the day is closed (it may have been entered by hand on the first day).
        const shift = D(closing.opening_float).minus(f.opening_float);
        f.opening_float = D(closing.opening_float).toFixed(2);
        f.expected_cash = D(f.expected_cash).plus(shift).toFixed(2);
      }
      return {
        branch_id: branchId, business_date: date, ...f,
        closing: closing ? this.view(closing) : null,
        changed_since_close: closing ? !D(closing.expected_cash).equals(D(f.expected_cash)) : false,
      };
    });
  }

  close(ctx: TenantContext, input: CashCloseInput, meta: RequestMeta) {
    return this.db.run(ctx.db, async (tx) => {
      const branchId = await this.branchFor(tx, ctx, input.branch_id);
      if (input.idempotency_key) {
        const prior = await tx.cash_closings.findFirst({ where: { salon_id: ctx.salonId, idempotency_key: input.idempotency_key }, include: { closed_by: { select: { full_name: true } } } });
        if (prior) {
          if (prior.branch_id !== branchId || ymd(prior.business_date) !== input.business_date || !D(prior.counted_cash).equals(D(input.counted_cash))) {
            throw AppError.conflict(ERROR_CODES.IDEMPOTENCY_CONFLICT, 'Idempotency key reused with different parameters');
          }
          return this.view(prior);
        }
      }
      if (input.business_date > localDate(new Date(), TZ)) throw AppError.unprocessable(ERROR_CODES.VALIDATION_FAILED, 'Cannot close a future day');
      await advisoryXactLock(tx, 'cash-close', `${branchId}:${input.business_date}`);
      if (await this.live(tx, ctx, branchId, input.business_date)) {
        throw AppError.conflict(ERROR_CODES.DAY_ALREADY_CLOSED, 'This day is already closed for this branch');
      }
      const f = await this.figures(tx, ctx, branchId, input.business_date);
      const opening = input.opening_float !== undefined ? D(input.opening_float) : D(f.opening_float);
      const expected = opening.plus(f.cash_in).minus(f.cash_refunds).minus(f.cash_expenses).minus(f.cash_payouts);
      const counted = D(input.counted_cash);
      const kept = D(input.float_kept);
      const row = await tx.cash_closings.create({
        data: {
          salon_id: ctx.salonId, branch_id: branchId, business_date: dateOnly(input.business_date),
          opening_float: opening, cash_in: D(f.cash_in), cash_refunds: D(f.cash_refunds), cash_expenses: D(f.cash_expenses), cash_payouts: D(f.cash_payouts),
          expected_cash: expected, counted_cash: counted, difference: counted.minus(expected), float_kept: kept, deposited: counted.minus(kept),
          summary: { collected: f.collected, refunds: f.refunds, sales: f.sales, open_invoices: f.open_invoices, drafts: f.drafts } as Prisma.InputJsonValue,
          notes: input.notes || null, idempotency_key: input.idempotency_key ?? null, closed_by_user_id: ctx.userId,
        },
        include: { closed_by: { select: { full_name: true } } },
      });
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: 'cash.close', entityType: 'cash_closing', entityId: row.id, after: row, meta });
      return this.view(row);
    });
  }

  list(ctx: TenantContext, q: CashClosingsQuery) {
    return this.db.run(ctx.db, async (tx) => {
      const branchId = await this.branchFor(tx, ctx, q.branch_id);
      const rows = await tx.cash_closings.findMany({
        where: {
          salon_id: ctx.salonId, branch_id: branchId,
          ...(q.from || q.to ? { business_date: { ...(q.from ? { gte: dateOnly(q.from) } : {}), ...(q.to ? { lte: dateOnly(q.to) } : {}) } } : {}),
        },
        orderBy: [{ business_date: 'desc' }, { closed_at: 'desc' }], take: 90,
        include: { closed_by: { select: { full_name: true } } },
      });
      return rows.map((r) => this.view(r));
    });
  }

  void(ctx: TenantContext, id: string, reason: string, meta: RequestMeta) {
    return this.db.run(ctx.db, async (tx) => {
      const c = await tx.cash_closings.findFirst({ where: { id, salon_id: ctx.salonId, ...(ctx.branchId ? { branch_id: ctx.branchId } : {}) } });
      if (!c) throw AppError.notFound('Closing');
      if (c.voided_at) throw AppError.unprocessable(ERROR_CODES.INVALID_STATUS_TRANSITION, 'Closing is already voided');
      const updated = await tx.cash_closings.update({
        where: { id }, data: { voided_at: new Date(), void_reason: reason, voided_by_user_id: ctx.userId },
        include: { closed_by: { select: { full_name: true } } },
      });
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: 'cash.reopen', entityType: 'cash_closing', entityId: id, before: c, after: updated, meta });
      return this.view(updated);
    });
  }
}
