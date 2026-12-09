import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ERROR_CODES } from '@barber/shared-types';
import { CreateExpenseInput, ExpenseListQuery } from '@barber/validation';
import { RequestMeta, TenantContext } from '../../common/auth-context';
import { AppError } from '../../common/errors/app-error';
import { Paginated } from '../../common/http/response.interceptor';
import { TenantDb } from '../../database/tenant-db.service';
import { AuditService } from '../audit/audit.service';
import { assertBranchAccess } from '../branches/branches.service';
import { D, ZERO } from './money';

const dateOnly = (s: string) => new Date(`${s}T00:00:00Z`);

/** Expenses are voided, never deleted (BR-P-6). */
@Injectable()
export class ExpensesService {
  constructor(private readonly db: TenantDb, private readonly audit: AuditService) {}

  list(ctx: TenantContext, q: ExpenseListQuery) {
    return this.db.run(ctx.db, async (tx) => {
      const where: Prisma.expensesWhereInput = {
        salon_id: ctx.salonId, voided_at: null,
        ...(ctx.branchId ? { branch_id: ctx.branchId } : q.branch_id ? { branch_id: q.branch_id } : {}),
        ...(q.from || q.to ? { expense_date: { ...(q.from ? { gte: dateOnly(q.from) } : {}), ...(q.to ? { lte: dateOnly(q.to) } : {}) } } : {}),
      };
      const [rows, total, agg] = await Promise.all([
        tx.expenses.findMany({ where, orderBy: [{ expense_date: 'desc' }, { created_at: 'desc' }], skip: (q.page - 1) * q.page_size, take: q.page_size }),
        tx.expenses.count({ where }),
        tx.expenses.aggregate({ where, _sum: { amount: true } }),
      ]);
      return Paginated.of(rows, total, q.page, q.page_size).withSummary({ total_amount: (agg._sum.amount ?? ZERO).toFixed(2) });
    });
  }

  create(ctx: TenantContext, input: CreateExpenseInput, meta: RequestMeta) {
    if (input.branch_id) assertBranchAccess(ctx, input.branch_id);
    else if (ctx.branchId) throw AppError.forbidden('Branch-scoped users must record expenses for their branch');
    return this.db.run(ctx.db, async (tx) => {
      if (input.branch_id && !(await tx.branches.findFirst({ where: { id: input.branch_id, salon_id: ctx.salonId } }))) throw AppError.notFound('Branch');
      const e = await tx.expenses.create({
        data: {
          salon_id: ctx.salonId, branch_id: input.branch_id ?? null, category: input.category, amount: D(input.amount),
          expense_date: dateOnly(input.expense_date), payment_method: input.payment_method, description: input.description ?? null,
          receipt_url: input.receipt_url ?? null, recorded_by_user_id: ctx.userId,
        },
      });
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: 'expense.create', entityType: 'expense', entityId: e.id, after: e, meta });
      return e;
    });
  }

  void(ctx: TenantContext, id: string, reason: string, meta: RequestMeta) {
    return this.db.run(ctx.db, async (tx) => {
      const e = await tx.expenses.findFirst({ where: { id, salon_id: ctx.salonId } });
      if (!e) throw AppError.notFound('Expense');
      if (e.branch_id) assertBranchAccess(ctx, e.branch_id);
      if (e.voided_at) throw AppError.unprocessable(ERROR_CODES.INVALID_STATUS_TRANSITION, 'Expense is already voided');
      const updated = await tx.expenses.update({ where: { id }, data: { voided_at: new Date(), void_reason: reason, voided_by_user_id: ctx.userId } });
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: 'expense.void', entityType: 'expense', entityId: id, before: e, after: updated, meta });
      return updated;
    });
  }
}
