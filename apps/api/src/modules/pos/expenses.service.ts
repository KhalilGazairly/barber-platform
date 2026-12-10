import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PLATFORM_DEFAULTS } from '@barber/configuration';
import { ERROR_CODES, PERMISSIONS } from '@barber/shared-types';
import { CreateExpenseInput, ExpenseListQuery } from '@barber/validation';
import { RequestMeta, TenantContext } from '../../common/auth-context';
import { AppError } from '../../common/errors/app-error';
import { Paginated } from '../../common/http/response.interceptor';
import { localDate } from '../../common/utils/time';
import { TenantDb, advisoryXactLock } from '../../database/tenant-db.service';
import { AuditService } from '../audit/audit.service';
import { assertBranchAccess } from '../branches/branches.service';
import { D, ZERO } from './money';

const TZ = PLATFORM_DEFAULTS.timezone;
const dateOnly = (s: string) => new Date(`${s}T00:00:00Z`);
const ymd = (d: Date) => d.toISOString().slice(0, 10);

type Row = Prisma.expensesGetPayload<{ include: { users_expenses_recorded_by_user_idTousers: { select: { full_name: true } } } }>;
const withNames = { users_expenses_recorded_by_user_idTousers: { select: { full_name: true } } } as const;

/** Expenses are voided, never deleted (BR-P-6). */
@Injectable()
export class ExpensesService {
  constructor(private readonly db: TenantDb, private readonly audit: AuditService) {}

  private view(e: Row) {
    const { users_expenses_recorded_by_user_idTousers: by, idempotency_key: _k, ...rest } = e;
    return { ...rest, expense_date: ymd(e.expense_date), recorded_by_name: by?.full_name ?? null };
  }

  /**
   * People who may only record expenses (the front desk) see just their own entries;
   * the salon's full spending (rent, salaries) needs expenses.read.
   */
  list(ctx: TenantContext, q: ExpenseListQuery) {
    return this.db.run(ctx.db, async (tx) => {
      const where: Prisma.expensesWhereInput = {
        salon_id: ctx.salonId,
        ...(ctx.branchId ? { branch_id: ctx.branchId } : q.branch_id ? { branch_id: q.branch_id } : {}),
        ...(ctx.permissions.has(PERMISSIONS.EXPENSES_READ) ? {} : { recorded_by_user_id: ctx.userId }),
        ...(q.from || q.to ? { expense_date: { ...(q.from ? { gte: dateOnly(q.from) } : {}), ...(q.to ? { lte: dateOnly(q.to) } : {}) } } : {}),
      };
      const live = { ...where, voided_at: null };
      const listed = q.include_voided ? where : live;
      const [rows, total, agg, byCategory, byMethod] = await Promise.all([
        tx.expenses.findMany({ where: listed, include: withNames, orderBy: [{ expense_date: 'desc' }, { created_at: 'desc' }], skip: (q.page - 1) * q.page_size, take: q.page_size }),
        tx.expenses.count({ where: listed }),
        tx.expenses.aggregate({ where: live, _sum: { amount: true } }),
        tx.expenses.groupBy({ by: ['category'], where: live, _sum: { amount: true }, orderBy: { category: 'asc' } }),
        tx.expenses.groupBy({ by: ['payment_method'], where: live, _sum: { amount: true }, orderBy: { payment_method: 'asc' } }),
      ]);
      return Paginated.of(rows.map((r) => this.view(r)), total, q.page, q.page_size).withSummary({
        total_amount: (agg._sum.amount ?? ZERO).toFixed(2),
        by_category: Object.fromEntries(byCategory.map((g) => [g.category, (g._sum.amount ?? ZERO).toFixed(2)])),
        by_method: Object.fromEntries(byMethod.map((g) => [g.payment_method, (g._sum.amount ?? ZERO).toFixed(2)])),
      });
    });
  }

  create(ctx: TenantContext, input: CreateExpenseInput, meta: RequestMeta) {
    if (input.branch_id) assertBranchAccess(ctx, input.branch_id);
    else if (ctx.branchId) throw AppError.forbidden('Branch-scoped users must record expenses for their branch');
    return this.db.run(ctx.db, async (tx) => {
      if (input.idempotency_key) {
        await advisoryXactLock(tx, 'expense', input.idempotency_key);
        const prior = await tx.expenses.findFirst({ where: { salon_id: ctx.salonId, idempotency_key: input.idempotency_key }, include: withNames });
        if (prior) {
          if ((prior.branch_id ?? null) !== (input.branch_id ?? null) || !D(prior.amount).equals(D(input.amount)) || ymd(prior.expense_date) !== input.expense_date
            || prior.category !== input.category || prior.payment_method !== input.payment_method) {
            throw AppError.conflict(ERROR_CODES.IDEMPOTENCY_CONFLICT, 'Idempotency key reused with different parameters');
          }
          return this.view(prior);
        }
      }
      if (input.expense_date > localDate(new Date(), TZ)) throw AppError.unprocessable(ERROR_CODES.VALIDATION_FAILED, 'Cannot record an expense for a future day');
      if (input.branch_id && !(await tx.branches.findFirst({ where: { id: input.branch_id, salon_id: ctx.salonId } }))) throw AppError.notFound('Branch');
      const e = await tx.expenses.create({
        data: {
          salon_id: ctx.salonId, branch_id: input.branch_id ?? null, category: input.category, amount: D(input.amount),
          expense_date: dateOnly(input.expense_date), payment_method: input.payment_method, description: input.description || null,
          receipt_url: input.receipt_url ?? null, recorded_by_user_id: ctx.userId, idempotency_key: input.idempotency_key ?? null,
        },
        include: withNames,
      });
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: 'expense.create', entityType: 'expense', entityId: e.id, after: e, meta });
      return this.view(e);
    });
  }

  void(ctx: TenantContext, id: string, reason: string, meta: RequestMeta) {
    return this.db.run(ctx.db, async (tx) => {
      const e = await tx.expenses.findFirst({ where: { id, salon_id: ctx.salonId } });
      if (!e) throw AppError.notFound('Expense');
      // A branch member never sees another branch's (or a salon-wide) expense.
      if (ctx.branchId && e.branch_id !== ctx.branchId) throw AppError.notFound('Expense');
      if (e.voided_at) throw AppError.unprocessable(ERROR_CODES.INVALID_STATUS_TRANSITION, 'Expense is already voided');
      const updated = await tx.expenses.update({ where: { id }, data: { voided_at: new Date(), void_reason: reason, voided_by_user_id: ctx.userId }, include: withNames });
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: 'expense.void', entityType: 'expense', entityId: id, before: e, after: updated, meta });
      return this.view(updated);
    });
  }
}
