import { Injectable } from '@nestjs/common';
import { ERROR_CODES } from '@barber/shared-types';
import {
  CreateStaffInput, CreateTimeOffInput, ScheduleQuery, SetStaffServicesInput, StaffListQuery, TransferStaffInput,
  UpdateStaffInput, WorkingPeriod,
} from '@barber/validation';
import { RequestMeta, TenantContext } from '../../common/auth-context';
import { AppError } from '../../common/errors/app-error';
import { addDays, zonedMinutesToUtc } from '../../common/utils/time';
import { TenantDb, Tx, advisoryXactLock } from '../../database/tenant-db.service';
import { AuditService } from '../audit/audit.service';
import { assertBranchAccess } from '../branches/branches.service';
import { PlanLimitsService } from '../saas/plan-limits.service';

/** BR-C-6: every barber period must lie inside a branch period of the same day. */
export function assertWithinBranchHours(staff: WorkingPeriod[], branch: WorkingPeriod[]): void {
  for (const p of staff) {
    const ok = branch.some((b) => b.day_of_week === p.day_of_week && b.start_minute <= p.start_minute && p.end_minute <= b.end_minute);
    if (!ok) {
      throw AppError.unprocessable(ERROR_CODES.OUTSIDE_WORKING_HOURS, 'Barber working hours must be within the branch working hours', { period: p });
    }
  }
}

const ACTIVE = ['pending', 'confirmed', 'checked_in', 'in_progress'] as const;

/** Deactivates the user's membership in the salon only when it is a plain BARBER membership. */
export async function deactivateBarberMembership(tx: Tx, salonId: string, userId: string): Promise<boolean> {
  const r = await tx.user_salon_roles.updateMany({ where: { salon_id: salonId, user_id: userId, is_active: true, roles: { code: 'BARBER' } }, data: { is_active: false } });
  return r.count > 0;
}

@Injectable()
export class StaffService {
  constructor(private readonly db: TenantDb, private readonly audit: AuditService, private readonly limits: PlanLimitsService) {}

  private scopeWhere(ctx: TenantContext) {
    return { salon_id: ctx.salonId, ...(ctx.branchId ? { branch_id: ctx.branchId } : {}) };
  }

  list(ctx: TenantContext, q: StaffListQuery) {
    return this.db.run(ctx.db, async (tx) => {
      const rows = await tx.staff.findMany({
        where: {
          ...this.scopeWhere(ctx),
          ...(q.branch_id ? { branch_id: q.branch_id } : {}),
          status: q.status ?? { not: 'terminated' },
          ...(q.service_id ? { staff_services: { some: { service_id: q.service_id } } } : {}),
        },
        include: { staff_services: { select: { service_id: true, custom_duration_minutes: true } } },
        orderBy: { display_name: 'asc' },
      });
      return rows.map(({ staff_services, ...s }) => ({ ...s, services: staff_services }));
    });
  }

  async get(ctx: TenantContext, id: string) {
    return this.db.run(ctx.db, (tx) => this.load(tx, ctx, id));
  }

  private async load(tx: Tx, ctx: TenantContext, id: string) {
    const s = await tx.staff.findFirst({
      where: { id, ...this.scopeWhere(ctx) },
      include: {
        staff_services: { select: { service_id: true, custom_duration_minutes: true } },
        staff_working_hours: { orderBy: [{ day_of_week: 'asc' }, { start_minute: 'asc' }] },
        staff_branch_history: { orderBy: { started_at: 'desc' } },
      },
    });
    if (!s) throw AppError.notFound('Staff member');
    const { staff_services, staff_working_hours, staff_branch_history, ...rest } = s;
    return {
      ...rest,
      services: staff_services,
      working_hours: staff_working_hours.map((h) => ({ day_of_week: h.day_of_week, start_minute: h.start_minute, end_minute: h.end_minute })),
      branch_history: staff_branch_history,
    };
  }

  private async branchHours(tx: Tx, ctx: TenantContext, branchId: string): Promise<WorkingPeriod[]> {
    const branch = await tx.branches.findFirst({ where: { id: branchId, salon_id: ctx.salonId, is_active: true } });
    if (!branch) throw AppError.unprocessable(ERROR_CODES.NOT_FOUND, 'Branch not found or inactive');
    return tx.branch_working_hours.findMany({ where: { branch_id: branchId }, select: { day_of_week: true, start_minute: true, end_minute: true } });
  }

  private async assertMemberUser(tx: Tx, ctx: TenantContext, userId: string) {
    const m = await tx.user_salon_roles.findFirst({ where: { salon_id: ctx.salonId, user_id: userId, is_active: true } });
    if (!m) throw AppError.unprocessable(ERROR_CODES.NOT_FOUND, 'user_id must be an active member of this salon');
  }

  async create(ctx: TenantContext, input: CreateStaffInput, meta: RequestMeta) {
    assertBranchAccess(ctx, input.branch_id);
    const id = await this.db.run(ctx.db, async (tx) => {
      await this.limits.assertCanAddStaff(tx, ctx.salonId);
      const hours = await this.branchHours(tx, ctx, input.branch_id);
      if (input.working_hours) assertWithinBranchHours(input.working_hours, hours);
      if (input.user_id) await this.assertMemberUser(tx, ctx, input.user_id);
      const { service_ids, working_hours, phone, hired_on, ...rest } = input;
      const s = await tx.staff.create({
        data: { ...rest, salon_id: ctx.salonId, phone_normalized: phone ?? null, hired_on: hired_on ? new Date(hired_on) : null },
      });
      await tx.staff_branch_history.create({ data: { salon_id: ctx.salonId, staff_id: s.id, branch_id: s.branch_id, reason: 'hired', changed_by_user_id: ctx.userId } });
      if (service_ids?.length) {
        await tx.staff_services.createMany({ data: service_ids.map((sid) => ({ salon_id: ctx.salonId, staff_id: s.id, service_id: sid })) });
      }
      if (working_hours?.length) {
        await tx.staff_working_hours.createMany({ data: working_hours.map((h) => ({ ...h, salon_id: ctx.salonId, staff_id: s.id })) });
      }
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: 'staff.created', entityType: 'staff', entityId: s.id, after: input, meta });
      return s.id;
    });
    return this.get(ctx, id);
  }

  async update(ctx: TenantContext, id: string, input: UpdateStaffInput, meta: RequestMeta) {
    await this.db.run(ctx.db, async (tx) => {
      const before = await tx.staff.findFirst({ where: { id, ...this.scopeWhere(ctx) } });
      if (!before) throw AppError.notFound('Staff member');
      if (input.status === 'active' && before.status !== 'active') await this.limits.assertCanAddStaff(tx, ctx.salonId);
      if (input.user_id) await this.assertMemberUser(tx, ctx, input.user_id);
      if (input.status === 'terminated' || input.status === 'inactive') {
        const future = await tx.appointments.count({ where: { staff_id: id, status: { in: [...ACTIVE] }, starts_at: { gt: new Date() } } });
        if (future > 0) throw AppError.conflict(ERROR_CODES.CONFLICT, `Reassign or cancel ${future} upcoming appointment(s) first`);
      }
      const { phone, ...rest } = input;
      const updated = await tx.staff.update({
        where: { id },
        data: {
          ...rest,
          ...(phone !== undefined ? { phone_normalized: phone } : {}),
          ...(input.status === 'terminated' ? { terminated_at: new Date(), is_bookable: false } : {}),
        },
      });
      if (input.status === 'terminated') {
        await tx.staff_branch_history.updateMany({ where: { staff_id: id, ended_at: null }, data: { ended_at: new Date() } });
        // a barber who leaves loses app access; owners and managers who also cut hair keep theirs
        if (before.user_id) await deactivateBarberMembership(tx, ctx.salonId, before.user_id);
      }
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: 'staff.updated', entityType: 'staff', entityId: id, before, after: updated, meta });
    });
    return this.get(ctx, id);
  }

  /** Decision #3 / BR-C-3/4: single active branch; history preserved. */
  async transfer(ctx: TenantContext, id: string, input: TransferStaffInput, meta: RequestMeta) {
    if (ctx.branchId) throw AppError.forbidden('Branch-restricted members cannot transfer staff');
    await this.db.run(ctx.db, async (tx) => {
      await advisoryXactLock(tx, 'staff', id);
      const s = await tx.staff.findFirst({ where: { id, salon_id: ctx.salonId } });
      if (!s) throw AppError.notFound('Staff member');
      if (s.status === 'terminated') throw AppError.unprocessable(ERROR_CODES.VALIDATION_FAILED, 'Terminated staff cannot be transferred');
      if (s.branch_id === input.branch_id) throw AppError.badRequest('Staff member already works at this branch');
      const hours = await this.branchHours(tx, ctx, input.branch_id);
      if (input.working_hours) assertWithinBranchHours(input.working_hours, hours);
      const future = await tx.appointments.count({ where: { staff_id: id, status: { in: [...ACTIVE] }, starts_at: { gt: new Date() } } });
      if (future > 0) throw AppError.conflict(ERROR_CODES.CONFLICT, `Reassign or cancel ${future} upcoming appointment(s) before the transfer`);
      const now = new Date();
      await tx.staff_branch_history.updateMany({ where: { staff_id: id, ended_at: null }, data: { ended_at: now } });
      await tx.staff_branch_history.create({
        data: { salon_id: ctx.salonId, staff_id: id, branch_id: input.branch_id, started_at: now, reason: input.reason ?? 'transfer', changed_by_user_id: ctx.userId },
      });
      await tx.staff.update({ where: { id }, data: { branch_id: input.branch_id } });
      // A barber's login follows them: a branch-limited membership moves to the new branch (salon-wide ones stay salon-wide).
      if (s.user_id) {
        await tx.user_salon_roles.updateMany({ where: { salon_id: ctx.salonId, user_id: s.user_id, branch_id: { not: null } }, data: { branch_id: input.branch_id } });
      }
      await tx.staff_working_hours.deleteMany({ where: { staff_id: id } });
      if (input.working_hours?.length) {
        await tx.staff_working_hours.createMany({ data: input.working_hours.map((h) => ({ ...h, salon_id: ctx.salonId, staff_id: id })) });
      }
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: 'staff.transferred', entityType: 'staff', entityId: id, before: { branch_id: s.branch_id }, after: { branch_id: input.branch_id }, meta });
    });
    return this.get(ctx, id);
  }

  async setWorkingHours(ctx: TenantContext, id: string, periods: WorkingPeriod[], meta: RequestMeta) {
    await this.db.run(ctx.db, async (tx) => {
      const s = await tx.staff.findFirst({ where: { id, ...this.scopeWhere(ctx) } });
      if (!s) throw AppError.notFound('Staff member');
      assertWithinBranchHours(periods, await this.branchHours(tx, ctx, s.branch_id));
      await tx.staff_working_hours.deleteMany({ where: { staff_id: id } });
      if (periods.length) await tx.staff_working_hours.createMany({ data: periods.map((h) => ({ ...h, salon_id: ctx.salonId, staff_id: id })) });
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: 'staff.hours_set', entityType: 'staff', entityId: id, after: periods, meta });
    });
    return this.get(ctx, id);
  }

  async setServices(ctx: TenantContext, id: string, input: SetStaffServicesInput, meta: RequestMeta) {
    await this.db.run(ctx.db, async (tx) => {
      const s = await tx.staff.findFirst({ where: { id, ...this.scopeWhere(ctx) } });
      if (!s) throw AppError.notFound('Staff member');
      await tx.staff_services.deleteMany({ where: { staff_id: id } });
      if (input.services.length) {
        await tx.staff_services.createMany({
          data: input.services.map((x) => ({ salon_id: ctx.salonId, staff_id: id, service_id: x.service_id, custom_duration_minutes: x.custom_duration_minutes ?? null })),
        });
      }
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: 'staff.services_set', entityType: 'staff', entityId: id, after: input, meta });
    });
    return this.get(ctx, id);
  }

  addTimeOff(ctx: TenantContext, id: string, input: CreateTimeOffInput, meta: RequestMeta) {
    return this.db.run(ctx.db, async (tx) => {
      const s = await tx.staff.findFirst({ where: { id, ...this.scopeWhere(ctx) } });
      if (!s) throw AppError.notFound('Staff member');
      if (!ctx.has('staff.schedule.manage') && ctx.staffId !== id) throw AppError.forbidden();
      const starts = new Date(input.starts_at);
      const ends = new Date(input.ends_at);
      const clashes = await tx.appointments.count({
        where: { staff_id: id, status: { in: [...ACTIVE] }, starts_at: { lt: ends }, blocked_until: { gt: starts } },
      });
      if (clashes > 0) throw AppError.conflict(ERROR_CODES.CONFLICT, `${clashes} active appointment(s) fall within this time off`);
      const row = await tx.staff_time_off.create({
        data: { salon_id: ctx.salonId, staff_id: id, type: input.type, starts_at: starts, ends_at: ends, reason: input.reason ?? null, created_by_user_id: ctx.userId },
      });
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: 'staff.time_off_added', entityType: 'staff_time_off', entityId: row.id, after: row, meta });
      return row;
    });
  }

  /** Working hours, time off and appointments for a local date range (max 31 days). */
  schedule(ctx: TenantContext, id: string, q: ScheduleQuery) {
    return this.db.run(ctx.db, async (tx) => {
      if (!ctx.has('staff.read') && ctx.staffId !== id) throw AppError.forbidden();
      const staff = await this.load(tx, ctx, id);
      const branch = await tx.branches.findFirstOrThrow({ where: { id: staff.branch_id } });
      if (q.to < q.from || addDays(q.from, 31) < q.to) throw AppError.badRequest('Range must be 1–31 days');
      const from = zonedMinutesToUtc(q.from, 0, branch.timezone);
      const to = zonedMinutesToUtc(addDays(q.to, 1), 0, branch.timezone);
      const [timeOff, appointments] = await Promise.all([
        tx.staff_time_off.findMany({ where: { staff_id: id, cancelled_at: null, starts_at: { lt: to }, ends_at: { gt: from } }, orderBy: { starts_at: 'asc' } }),
        tx.appointments.findMany({
          where: { staff_id: id, starts_at: { gte: from, lt: to } },
          include: { appointment_items: { orderBy: { sequence: 'asc' } }, customers_appointments_salon_id_customer_idTocustomers: { select: { id: true, full_name: true, phone_normalized: true } } },
          orderBy: { starts_at: 'asc' },
        }),
      ]);
      return {
        staff: { id: staff.id, display_name: staff.display_name, branch_id: staff.branch_id },
        timezone: branch.timezone,
        working_hours: staff.working_hours,
        time_off: timeOff,
        appointments: appointments.map(({ customers_appointments_salon_id_customer_idTocustomers: c, appointment_items, ...a }) => ({ ...a, items: appointment_items, customer: c })),
      };
    });
  }
}
