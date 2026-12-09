import { Injectable } from '@nestjs/common';
import { CreateBranchInput, UpdateBranchInput, WorkingPeriod } from '@barber/validation';
import { RequestMeta, TenantContext } from '../../common/auth-context';
import { AppError } from '../../common/errors/app-error';
import { TenantDb, Tx } from '../../database/tenant-db.service';
import { AuditService } from '../audit/audit.service';
import { PlanLimitsService } from '../saas/plan-limits.service';

/** Members restricted to one branch may only touch that branch. */
export function assertBranchAccess(ctx: TenantContext, branchId: string): void {
  if (ctx.branchId && ctx.branchId !== branchId) throw AppError.forbidden('You do not have access to this branch');
}

@Injectable()
export class BranchesService {
  constructor(private readonly db: TenantDb, private readonly audit: AuditService, private readonly limits: PlanLimitsService) {}

  list(ctx: TenantContext) {
    return this.db.run(ctx.db, (tx) =>
      tx.branches.findMany({
        where: { salon_id: ctx.salonId, ...(ctx.branchId ? { id: ctx.branchId } : {}) },
        include: { branch_working_hours: { orderBy: [{ day_of_week: 'asc' }, { start_minute: 'asc' }] } },
        orderBy: { created_at: 'asc' },
      }),
    ).then((rows) => rows.map(({ branch_working_hours, ...b }) => ({ ...b, working_hours: branch_working_hours.map(stripHours) })));
  }

  async get(ctx: TenantContext, id: string) {
    assertBranchAccess(ctx, id);
    return this.db.run(ctx.db, async (tx) => {
      const b = await tx.branches.findFirst({
        where: { id, salon_id: ctx.salonId },
        include: { branch_working_hours: { orderBy: [{ day_of_week: 'asc' }, { start_minute: 'asc' }] } },
      });
      if (!b) throw AppError.notFound('Branch');
      const { branch_working_hours, ...rest } = b;
      return { ...rest, working_hours: branch_working_hours.map(stripHours) };
    });
  }

  async create(ctx: TenantContext, input: CreateBranchInput, meta: RequestMeta) {
    if (ctx.branchId) throw AppError.forbidden('Branch-restricted members cannot create branches');
    const id = await this.db.run(ctx.db, async (tx) => {
      await this.limits.assertCanAddBranch(tx, ctx.salonId);
      const { working_hours, phone, ...rest } = input;
      const b = await tx.branches.create({ data: { ...rest, phone_normalized: phone ?? null, salon_id: ctx.salonId } });
      if (working_hours?.length) await this.replaceHours(tx, ctx.salonId, b.id, working_hours);
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: 'branch.created', entityType: 'branch', entityId: b.id, after: input, meta });
      return b.id;
    });
    return this.get(ctx, id);
  }

  async update(ctx: TenantContext, id: string, input: UpdateBranchInput, meta: RequestMeta) {
    assertBranchAccess(ctx, id);
    await this.db.run(ctx.db, async (tx) => {
      const before = await tx.branches.findFirst({ where: { id, salon_id: ctx.salonId } });
      if (!before) throw AppError.notFound('Branch');
      if (input.is_active === true && !before.is_active) await this.limits.assertCanAddBranch(tx, ctx.salonId);
      if (input.is_active === false) {
        const staffCount = await tx.staff.count({ where: { branch_id: id, status: 'active' } });
        if (staffCount > 0) throw AppError.unprocessable('BRANCH_HAS_STAFF', 'Transfer or deactivate the branch staff first');
      }
      const { working_hours, phone, ...rest } = input;
      const updated = await tx.branches.update({
        where: { id },
        data: { ...rest, ...(phone !== undefined ? { phone_normalized: phone } : {}) },
      });
      if (working_hours) await this.replaceHours(tx, ctx.salonId, id, working_hours);
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: 'branch.updated', entityType: 'branch', entityId: id, before, after: { ...updated, working_hours }, meta });
    });
    return this.get(ctx, id);
  }

  private async replaceHours(tx: Tx, salonId: string, branchId: string, periods: WorkingPeriod[]) {
    await tx.branch_working_hours.deleteMany({ where: { branch_id: branchId } });
    if (periods.length) {
      await tx.branch_working_hours.createMany({ data: periods.map((p) => ({ ...p, salon_id: salonId, branch_id: branchId })) });
    }
  }
}

function stripHours(h: { day_of_week: number; start_minute: number; end_minute: number }) {
  return { day_of_week: h.day_of_week, start_minute: h.start_minute, end_minute: h.end_minute };
}
