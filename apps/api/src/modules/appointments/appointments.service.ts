import { Injectable } from '@nestjs/common';
import { Prisma, appointment_status, appointments } from '@prisma/client';
import { ERROR_CODES } from '@barber/shared-types';
import {
  AppointmentListQuery, AvailabilityQuery, CreateAppointmentInput, RescheduleAppointmentInput,
} from '@barber/validation';
import { RequestMeta, TenantContext } from '../../common/auth-context';
import { AppError } from '../../common/errors/app-error';
import { Paginated } from '../../common/http/response.interceptor';
import { zonedParts } from '../../common/utils/time';
import { TenantDb, Tx } from '../../database/tenant-db.service';
import { AuditService } from '../audit/audit.service';
import { assertBranchAccess } from '../branches/branches.service';
import { NotificationsService } from '../notifications/notifications.service';
import { Actor, BookingEngine } from './booking.engine';

export type Transition = 'confirm' | 'check_in' | 'start' | 'complete' | 'cancel' | 'no_show';

/** BR-B-10 state machine. */
export const TRANSITIONS: Record<Transition, { from: appointment_status[]; to: appointment_status; stamp: keyof appointments }> = {
  confirm: { from: ['pending'], to: 'confirmed', stamp: 'confirmed_at' },
  check_in: { from: ['pending', 'confirmed'], to: 'checked_in', stamp: 'checked_in_at' },
  start: { from: ['confirmed', 'checked_in'], to: 'in_progress', stamp: 'started_at' },
  complete: { from: ['in_progress'], to: 'completed', stamp: 'completed_at' },
  cancel: { from: ['pending', 'confirmed', 'checked_in'], to: 'cancelled', stamp: 'cancelled_at' },
  no_show: { from: ['pending', 'confirmed'], to: 'no_show', stamp: 'no_show_at' },
};

const fmt = (d: Date, tz: string) => {
  const p = zonedParts(d, tz);
  return { date: `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`, time: `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}` };
};

export const APPOINTMENT_INCLUDE = {
  appointment_items: { orderBy: { sequence: 'asc' } },
  staff: { select: { id: true, display_name: true, photo_url: true } },
  customers_appointments_salon_id_customer_idTocustomers: { select: { id: true, full_name: true, phone_normalized: true } },
  branches: { select: { id: true, name: true, timezone: true } },
} satisfies Prisma.appointmentsInclude;

type FullAppointment = Prisma.appointmentsGetPayload<{ include: typeof APPOINTMENT_INCLUDE }>;

export function presentAppointment(a: FullAppointment) {
  const { appointment_items, customers_appointments_salon_id_customer_idTocustomers: customer, branches, staff, ...rest } = a;
  return { ...rest, items: appointment_items, customer, staff, branch: branches };
}

@Injectable()
export class AppointmentsService {
  constructor(
    private readonly db: TenantDb,
    private readonly engine: BookingEngine,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  /** Barbers with only appointments.read_own see their own appointments. */
  private ownScope(ctx: TenantContext): Prisma.appointmentsWhereInput {
    if (ctx.has('appointments.read')) return ctx.branchId ? { branch_id: ctx.branchId } : {};
    if (ctx.has('appointments.read_own') && ctx.staffId) return { staff_id: ctx.staffId };
    return { id: '00000000-0000-0000-0000-000000000000' };
  }

  availability(ctx: TenantContext, q: AvailabilityQuery) {
    assertBranchAccess(ctx, q.branch_id);
    return this.db.run(ctx.db, (tx) =>
      this.engine.availability(tx, { salonId: ctx.salonId, branchId: q.branch_id, date: q.date, serviceIds: q.service_ids, staffId: q.staff_id, customerFacing: false }),
    );
  }

  list(ctx: TenantContext, q: AppointmentListQuery) {
    return this.db.run(ctx.db, async (tx) => {
      const where: Prisma.appointmentsWhereInput = {
        salon_id: ctx.salonId,
        AND: [
          this.ownScope(ctx),
          {
            ...(q.branch_id ? { branch_id: q.branch_id } : {}),
            ...(q.staff_id ? { staff_id: q.staff_id } : {}),
            ...(q.customer_id ? { customer_id: q.customer_id } : {}),
            ...(q.status?.length ? { status: { in: q.status } } : {}),
            ...(q.from || q.to ? { starts_at: { ...(q.from ? { gte: new Date(q.from) } : {}), ...(q.to ? { lt: new Date(q.to) } : {}) } } : {}),
          },
        ],
      };
      const [total, rows] = await Promise.all([
        tx.appointments.count({ where }),
        tx.appointments.findMany({ where, include: APPOINTMENT_INCLUDE, orderBy: { starts_at: 'asc' }, skip: (q.page - 1) * q.page_size, take: q.page_size }),
      ]);
      return Paginated.of(rows.map(presentAppointment), total, q.page, q.page_size);
    });
  }

  get(ctx: TenantContext, id: string) {
    return this.db.run(ctx.db, async (tx) => {
      const a = await tx.appointments.findFirst({
        where: { id, salon_id: ctx.salonId, AND: [this.ownScope(ctx)] },
        include: { ...APPOINTMENT_INCLUDE, appointment_status_history: { orderBy: { created_at: 'asc' } }, appointment_reschedule_history: { orderBy: { created_at: 'asc' } } },
      });
      if (!a) throw AppError.notFound('Appointment');
      const { appointment_status_history, appointment_reschedule_history, ...base } = a;
      return { ...presentAppointment(base), status_history: appointment_status_history, reschedule_history: appointment_reschedule_history };
    });
  }

  async create(ctx: TenantContext, input: CreateAppointmentInput, meta: RequestMeta) {
    assertBranchAccess(ctx, input.branch_id);
    const id = await this.db.run(ctx.db, async (tx) => {
      const appt = await this.engine.book(tx, {
        salonId: ctx.salonId, branchId: input.branch_id, staffId: input.staff_id, serviceIds: input.service_ids,
        startsAt: new Date(input.starts_at), customerId: input.customer_id, source: input.source,
        actor: { type: 'user', userId: ctx.userId }, customerNote: input.customer_note, internalNote: input.internal_note,
        customerFacing: false,
      });
      await this.afterBooked(tx, appt);
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: 'appointment.created', entityType: 'appointment', entityId: appt.id, after: appt, meta });
      return appt.id;
    });
    return this.get(ctx, id);
  }

  async reschedule(ctx: TenantContext, id: string, input: RescheduleAppointmentInput, meta: RequestMeta) {
    await this.db.run(ctx.db, async (tx) => {
      const before = await this.load(tx, ctx, id);
      let appt = before;
      if (input.starts_at || (input.staff_id && input.staff_id !== before.staff_id)) {
        appt = await this.engine.reschedule(tx, ctx.salonId, id, { startsAt: input.starts_at ? new Date(input.starts_at) : undefined, staffId: input.staff_id }, { type: 'user', userId: ctx.userId }, false, input.reason);
        await this.notifyRescheduled(tx, appt);
      }
      if (input.internal_note !== undefined || input.customer_note !== undefined) {
        appt = await tx.appointments.update({ where: { id }, data: { internal_note: input.internal_note, customer_note: input.customer_note } });
      }
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: 'appointment.updated', entityType: 'appointment', entityId: id, before, after: appt, meta });
    });
    return this.get(ctx, id);
  }

  async transition(ctx: TenantContext, id: string, action: Transition, reason: string | undefined, meta: RequestMeta) {
    await this.db.run(ctx.db, async (tx) => {
      const appt = await this.load(tx, ctx, id);
      // barbers without full access may only serve their own appointments
      if (!ctx.has('appointments.manage') && ctx.staffId !== appt.staff_id) throw AppError.forbidden('You can only update your own appointments');
      if ((action === 'cancel' || action === 'confirm') && !ctx.has('appointments.manage')) throw AppError.forbidden();
      await this.applyTransition(tx, appt, action, { type: 'user', userId: ctx.userId }, reason);
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: `appointment.${action}`, entityType: 'appointment', entityId: id, before: { status: appt.status }, after: { reason }, meta });
    });
    return this.get(ctx, id);
  }

  /** Shared by business and customer flows. Uses a conditional UPDATE so concurrent transitions cannot both win. */
  async applyTransition(tx: Tx, appt: appointments, action: Transition, actor: Actor, reason?: string) {
    const t = TRANSITIONS[action];
    if (!t.from.includes(appt.status)) {
      throw AppError.unprocessable(ERROR_CODES.INVALID_STATUS_TRANSITION, `Cannot ${action.replace('_', ' ')} an appointment that is ${appt.status}`);
    }
    if (action === 'no_show' && appt.starts_at > new Date()) {
      throw AppError.unprocessable(ERROR_CODES.INVALID_STATUS_TRANSITION, 'No-show can only be recorded after the start time');
    }
    const now = new Date();
    const data: Prisma.appointmentsUpdateManyMutationInput = { status: t.to, [t.stamp]: now };
    if (action === 'cancel') Object.assign(data, { cancelled_by: actor.type, cancellation_reason: reason ?? null });
    const res = await tx.appointments.updateMany({ where: { id: appt.id, status: appt.status }, data });
    if (res.count !== 1) throw AppError.conflict(ERROR_CODES.CONFLICT, 'The appointment was changed by someone else, reload and retry');
    await this.engine.history(tx, appt.salon_id, appt.id, appt.status, t.to, actor, reason);
    if (action === 'cancel') {
      await this.notifications.cancelScheduled(tx, appt.salon_id, `appt:${appt.id}:reminder`);
      await this.notify(tx, appt, 'booking_cancelled', `appt:${appt.id}:cancelled`);
    }
    if (action === 'confirm') await this.notify(tx, appt, 'booking_confirmed', `appt:${appt.id}:confirmed`);
  }

  async afterBooked(tx: Tx, appt: appointments) {
    if (appt.status === 'confirmed') await this.notify(tx, appt, 'booking_confirmed', `appt:${appt.id}:confirmed`);
    await this.scheduleReminder(tx, appt);
  }

  private async notifyRescheduled(tx: Tx, appt: appointments) {
    await this.notifications.cancelScheduled(tx, appt.salon_id, `appt:${appt.id}:reminder`);
    await this.notify(tx, appt, 'booking_rescheduled', `appt:${appt.id}:rescheduled:${appt.starts_at.toISOString()}`);
    await this.scheduleReminder(tx, appt);
  }

  private async scheduleReminder(tx: Tx, appt: appointments) {
    const at = new Date(appt.starts_at.getTime() - 2 * 3_600_000);
    if (at > new Date()) await this.notify(tx, appt, 'booking_reminder', `appt:${appt.id}:reminder:${appt.starts_at.toISOString()}`, at);
  }

  private async notify(tx: Tx, appt: appointments, type: string, dedupeKey: string, scheduledFor?: Date) {
    const [salon, branch, staff] = await Promise.all([
      tx.salons.findUniqueOrThrow({ where: { id: appt.salon_id }, select: { name: true } }),
      tx.branches.findUniqueOrThrow({ where: { id: appt.branch_id }, select: { timezone: true } }),
      tx.staff.findUniqueOrThrow({ where: { id: appt.staff_id }, select: { display_name: true } }),
    ]);
    const { date, time } = fmt(appt.starts_at, branch.timezone);
    await this.notifications.enqueue(tx, {
      salonId: appt.salon_id, customerId: appt.customer_id, type, dedupeKey, scheduledFor,
      vars: { salon_name: salon.name, date, time, staff_name: staff.display_name },
      data: { appointment_id: appt.id, type },
    });
  }

  private async load(tx: Tx, ctx: TenantContext, id: string) {
    const a = await tx.appointments.findFirst({ where: { id, salon_id: ctx.salonId, AND: [this.ownScope(ctx)] } });
    if (!a) throw AppError.notFound('Appointment');
    return a;
  }
}
