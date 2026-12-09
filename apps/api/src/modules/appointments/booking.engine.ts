import { Injectable } from '@nestjs/common';
import { Prisma, appointment_status, booking_source, salon_settings } from '@prisma/client';
import { ERROR_CODES } from '@barber/shared-types';
import { AppError } from '../../common/errors/app-error';
import { addDays, localDate, zonedMinutesToUtc } from '../../common/utils/time';
import { Tx, advisoryXactLock } from '../../database/tenant-db.service';
import { CatalogService, PricedLine } from '../scheduling/catalog.service';
import { Interval, Plan, computeSlots, overlaps, planSequence, withinWorkingTime } from '../scheduling/engine';

export const ACTIVE_STATUSES: appointment_status[] = ['pending', 'confirmed', 'checked_in', 'in_progress'];

export interface Actor { type: 'user' | 'customer' | 'system'; userId?: string | null; customerId?: string | null }

export interface BookingRequest {
  salonId: string;
  branchId: string;
  staffId?: string | null;
  serviceIds: string[];
  startsAt: Date;
  customerId: string;
  source: booking_source;
  actor: Actor;
  customerNote?: string | null;
  internalNote?: string | null;
  /** customer-app rules: min notice, online-bookable services, auto-confirm setting */
  customerFacing: boolean;
  queueEntryId?: string | null;
}

interface Candidate { staffId: string; lines: PricedLine[]; plan: Plan }

/**
 * The booking engine. All validations of BR-B-* run inside the caller's
 * transaction with a per-barber advisory lock; the exclusion constraint
 * appointments_no_overlap is the final guarantee against double booking.
 */
@Injectable()
export class BookingEngine {
  constructor(private readonly catalog: CatalogService) {}

  async settings(tx: Tx, salonId: string): Promise<salon_settings> {
    return tx.salon_settings.findUniqueOrThrow({ where: { salon_id: salonId } });
  }

  async activeBranch(tx: Tx, salonId: string, branchId: string) {
    const b = await tx.branches.findFirst({ where: { id: branchId, salon_id: salonId, is_active: true } });
    if (!b) throw AppError.unprocessable(ERROR_CODES.NOT_FOUND, 'Branch not found or inactive');
    return b;
  }

  private assertNotice(start: Date, s: salon_settings, customerFacing: boolean) {
    const now = Date.now();
    const minStart = customerFacing ? now + s.min_booking_notice_minutes * 60_000 : now - 15 * 60_000;
    if (start.getTime() < minStart) {
      throw AppError.unprocessable(ERROR_CODES.BOOKING_NOTICE_VIOLATION, customerFacing
        ? `Bookings must be made at least ${s.min_booking_notice_minutes} minutes in advance`
        : 'Cannot book in the past');
    }
    if (start.getTime() > now + s.max_booking_advance_days * 86_400_000) {
      throw AppError.unprocessable(ERROR_CODES.BOOKING_NOTICE_VIOLATION, `Bookings can be made up to ${s.max_booking_advance_days} days ahead`);
    }
  }

  /** Busy intervals of a barber in a window: appointments, time off, other customers' holds. */
  async busy(tx: Tx, staffIds: string[], from: Date, to: Date, opts: { excludeAppointmentId?: string; customerId?: string } = {}): Promise<Map<string, Interval[]>> {
    const [appts, timeOff, holds] = await Promise.all([
      tx.appointments.findMany({
        where: {
          staff_id: { in: staffIds }, status: { in: ACTIVE_STATUSES }, starts_at: { lt: to }, blocked_until: { gt: from },
          ...(opts.excludeAppointmentId ? { id: { not: opts.excludeAppointmentId } } : {}),
        },
        select: { staff_id: true, starts_at: true, blocked_until: true },
      }),
      tx.staff_time_off.findMany({
        where: { staff_id: { in: staffIds }, cancelled_at: null, starts_at: { lt: to }, ends_at: { gt: from } },
        select: { staff_id: true, starts_at: true, ends_at: true },
      }),
      tx.booking_holds.findMany({
        where: {
          staff_id: { in: staffIds }, expires_at: { gt: new Date() }, starts_at: { lt: to }, ends_at: { gt: from },
          ...(opts.customerId ? { OR: [{ customer_id: null }, { customer_id: { not: opts.customerId } }] } : {}),
        },
        select: { staff_id: true, starts_at: true, ends_at: true },
      }),
    ]);
    const m = new Map<string, Interval[]>(staffIds.map((id) => [id, []]));
    for (const a of appts) m.get(a.staff_id)!.push({ start: a.starts_at.getTime(), end: a.blocked_until.getTime() });
    for (const t of timeOff) m.get(t.staff_id)!.push({ start: t.starts_at.getTime(), end: t.ends_at.getTime() });
    for (const h of holds) m.get(h.staff_id)!.push({ start: h.starts_at.getTime(), end: h.ends_at.getTime() });
    return m;
  }

  /** Returns null when the barber can take the booking, else an error code. */
  private async checkStaff(
    tx: Tx, req: BookingRequest, settings: salon_settings, tz: string, staffId: string, excludeAppointmentId?: string,
  ): Promise<{ ok: Candidate } | { error: AppError }> {
    const staff = await tx.staff.findFirst({ where: { id: staffId, salon_id: req.salonId } });
    if (!staff || staff.status !== 'active' || !staff.is_bookable || staff.branch_id !== req.branchId) {
      return { error: AppError.unprocessable(ERROR_CODES.SERVICE_NOT_PROVIDED, 'The barber is not available in this branch') };
    }
    let lines: PricedLine[];
    try {
      lines = await this.catalog.resolveLines(tx, {
        salonId: req.salonId, branchId: req.branchId, staffId, serviceIds: req.serviceIds, settings, onlineOnly: req.customerFacing,
      });
    } catch (e) {
      return { error: e as AppError };
    }
    const plan = planSequence(req.startsAt.getTime(), lines);
    const [branchHours, staffHours] = await Promise.all([
      this.catalog.branchHours(tx, req.branchId),
      this.catalog.staffHours(tx, [staffId]),
    ]);
    if (!withinWorkingTime(branchHours, staffHours.get(staffId)!, { start: plan.start, end: plan.end }, tz)) {
      return { error: AppError.unprocessable(ERROR_CODES.OUTSIDE_WORKING_HOURS, 'The booking is outside branch or barber working hours') };
    }
    const busy = (await this.busy(tx, [staffId], new Date(plan.start), new Date(plan.blockedUntil), { excludeAppointmentId, customerId: req.customerId })).get(staffId)!;
    if (busy.some((b) => overlaps(b, { start: plan.start, end: plan.blockedUntil }))) {
      return { error: AppError.conflict(ERROR_CODES.SLOT_UNAVAILABLE, 'The barber is not available at this time') };
    }
    return { ok: { staffId, lines, plan } };
  }

  async book(tx: Tx, req: BookingRequest) {
    const settings = await this.settings(tx, req.salonId);
    if (req.customerFacing && !settings.allow_online_booking) throw AppError.forbidden('Online booking is disabled for this salon');
    const branch = await this.activeBranch(tx, req.salonId, req.branchId);
    const customer = await tx.customers.findFirst({ where: { id: req.customerId, salon_id: req.salonId, deleted_at: null } });
    if (!customer) throw AppError.unprocessable(ERROR_CODES.NOT_FOUND, 'Customer not found');
    if (customer.status === 'blocked') throw AppError.forbidden('This customer is blocked from booking');
    this.assertNotice(req.startsAt, settings, req.customerFacing);

    let candidates: string[];
    if (req.staffId) {
      candidates = [req.staffId];
    } else {
      const eligible = await this.catalog.eligibleStaff(tx, req.branchId, req.serviceIds);
      // prefer the least busy barber that day
      const day = localDate(req.startsAt, branch.timezone);
      const from = zonedMinutesToUtc(day, 0, branch.timezone);
      const to = zonedMinutesToUtc(addDays(day, 1), 0, branch.timezone);
      const counts = await tx.appointments.groupBy({
        by: ['staff_id'], where: { staff_id: { in: eligible.map((e) => e.id) }, status: { in: ACTIVE_STATUSES }, starts_at: { gte: from, lt: to } },
        _count: { _all: true },
      });
      const load = new Map(counts.map((c) => [c.staff_id, c._count._all]));
      candidates = eligible.map((e) => e.id).sort((a, b) => (load.get(a) ?? 0) - (load.get(b) ?? 0));
      if (!candidates.length) throw AppError.unprocessable(ERROR_CODES.NO_ELIGIBLE_BARBER, 'No barber provides all selected services in this branch');
    }

    let chosen: Candidate | undefined;
    let lastError: AppError | undefined;
    for (const staffId of candidates) {
      await advisoryXactLock(tx, 'staff-booking', staffId);
      const r = await this.checkStaff(tx, req, settings, branch.timezone, staffId);
      if ('ok' in r) { chosen = r.ok; break; }
      lastError = r.error;
    }
    if (!chosen) {
      if (!req.staffId) throw AppError.conflict(ERROR_CODES.SLOT_UNAVAILABLE, 'No barber is available at this time');
      throw lastError!;
    }

    const status: appointment_status = req.customerFacing && !settings.auto_confirm_bookings ? 'pending' : 'confirmed';
    const subtotal = chosen.lines.reduce((s, l) => s.plus(l.price), new Prisma.Decimal(0));
    const appt = await tx.appointments.create({
      data: {
        salon_id: req.salonId, branch_id: req.branchId, customer_id: req.customerId, staff_id: chosen.staffId,
        status, source: req.source, starts_at: new Date(chosen.plan.start), ends_at: new Date(chosen.plan.end),
        blocked_until: new Date(chosen.plan.blockedUntil), total_duration_minutes: chosen.plan.totalMinutes,
        subtotal, currency: 'EGP', customer_note: req.customerNote ?? null, internal_note: req.internalNote ?? null,
        confirmed_at: status === 'confirmed' ? new Date() : null,
        created_by_user_id: req.actor.userId ?? null, created_by_customer_id: req.actor.customerId ?? null,
        queue_entry_id: req.queueEntryId ?? null,
      },
    });
    await tx.appointment_items.createMany({
      data: chosen.plan.items.map((it, i) => ({
        salon_id: req.salonId, appointment_id: appt.id, service_id: it.service_id, sequence: it.sequence,
        service_name_ar_snapshot: chosen!.lines[i].name_ar, service_name_en_snapshot: chosen!.lines[i].name_en,
        price_snapshot: chosen!.lines[i].price, duration_minutes_snapshot: it.duration_minutes,
        buffer_minutes_snapshot: it.buffer_minutes, starts_at: new Date(it.start), ends_at: new Date(it.end),
      })),
    });
    await this.history(tx, req.salonId, appt.id, null, status, req.actor);
    return appt;
  }

  async history(tx: Tx, salonId: string, appointmentId: string, from: appointment_status | null, to: appointment_status, actor: Actor, reason?: string) {
    await tx.appointment_status_history.create({
      data: {
        salon_id: salonId, appointment_id: appointmentId, from_status: from, to_status: to, actor_type: actor.type,
        changed_by_user_id: actor.userId ?? null, changed_by_customer_id: actor.customerId ?? null, reason: reason ?? null,
      },
    });
  }

  /** Reschedule / reassign keeping service snapshots (BR-B-11). */
  async reschedule(tx: Tx, salonId: string, appointmentId: string, change: { startsAt?: Date; staffId?: string }, actor: Actor, customerFacing: boolean, reason?: string) {
    const appt = await tx.appointments.findFirst({ where: { id: appointmentId, salon_id: salonId }, include: { appointment_items: { orderBy: { sequence: 'asc' } } } });
    if (!appt) throw AppError.notFound('Appointment');
    if (!['pending', 'confirmed'].includes(appt.status)) {
      throw AppError.unprocessable(ERROR_CODES.INVALID_STATUS_TRANSITION, `Cannot reschedule an appointment that is ${appt.status}`);
    }
    const settings = await this.settings(tx, salonId);
    const branch = await this.activeBranch(tx, salonId, appt.branch_id);
    const startsAt = change.startsAt ?? appt.starts_at;
    const staffId = change.staffId ?? appt.staff_id;
    this.assertNotice(startsAt, settings, customerFacing);
    await advisoryXactLock(tx, 'staff-booking', staffId);
    const req: BookingRequest = {
      salonId, branchId: appt.branch_id, staffId, serviceIds: appt.appointment_items.map((i) => i.service_id), startsAt,
      customerId: appt.customer_id, source: appt.source, actor, customerFacing,
    };
    const r = await this.checkStaff(tx, req, settings, branch.timezone, staffId, appt.id);
    if ('error' in r) throw r.error;
    // keep price snapshots; durations follow the (possibly new) barber
    const plan = r.ok.plan;
    const updated = await tx.appointments.update({
      where: { id: appt.id },
      data: {
        starts_at: new Date(plan.start), ends_at: new Date(plan.end), blocked_until: new Date(plan.blockedUntil),
        total_duration_minutes: plan.totalMinutes, staff_id: staffId,
      },
    });
    for (const it of plan.items) {
      await tx.appointment_items.updateMany({
        where: { appointment_id: appt.id, sequence: it.sequence },
        data: { starts_at: new Date(it.start), ends_at: new Date(it.end), duration_minutes_snapshot: it.duration_minutes, buffer_minutes_snapshot: it.buffer_minutes },
      });
    }
    await tx.appointment_reschedule_history.create({
      data: {
        salon_id: salonId, appointment_id: appt.id, old_starts_at: appt.starts_at, old_ends_at: appt.ends_at, old_staff_id: appt.staff_id,
        new_starts_at: updated.starts_at, new_ends_at: updated.ends_at, new_staff_id: staffId, actor_type: actor.type,
        changed_by_user_id: actor.userId ?? null, changed_by_customer_id: actor.customerId ?? null, reason: reason ?? null,
      },
    });
    return updated;
  }

  /** Available slots for a branch/date/services, optionally for one barber. */
  async availability(tx: Tx, p: { salonId: string; branchId: string; date: string; serviceIds: string[]; staffId?: string; customerFacing: boolean; customerId?: string }) {
    const settings = await this.settings(tx, p.salonId);
    const branch = await this.activeBranch(tx, p.salonId, p.branchId);
    const eligible = (await this.catalog.eligibleStaff(tx, p.branchId, p.serviceIds)).filter((s) => !p.staffId || s.id === p.staffId);
    if (!eligible.length) return { date: p.date, timezone: branch.timezone, slots: [], staff: [] };
    const from = zonedMinutesToUtc(p.date, 0, branch.timezone);
    const to = zonedMinutesToUtc(addDays(p.date, 2), 0, branch.timezone);
    const [branchHours, staffHours, busy] = await Promise.all([
      this.catalog.branchHours(tx, p.branchId),
      this.catalog.staffHours(tx, eligible.map((e) => e.id)),
      this.busy(tx, eligible.map((e) => e.id), from, to, { customerId: p.customerId }),
    ]);
    const staffInputs = [];
    let lines: PricedLine[] | undefined;
    for (const e of eligible) {
      let l: PricedLine[];
      try {
        l = await this.catalog.resolveLines(tx, { salonId: p.salonId, branchId: p.branchId, staffId: e.id, serviceIds: p.serviceIds, settings, onlineOnly: p.customerFacing });
      } catch { continue; }
      lines ??= l;
      staffInputs.push({ staff_id: e.id, periods: staffHours.get(e.id)!, busy: busy.get(e.id)!, lines: l });
    }
    const now = Date.now();
    const slots = staffInputs.flatMap((s) =>
      computeSlots({
        date: p.date, tz: branch.timezone, branchPeriods: branchHours, staff: [s], lines: s.lines,
        slotIntervalMinutes: settings.booking_slot_interval_minutes,
        earliestStart: p.customerFacing ? now + settings.min_booking_notice_minutes * 60_000 : now,
        latestStart: now + settings.max_booking_advance_days * 86_400_000,
      }),
    );
    const merged = new Map<string, { starts_at: string; ends_at: string; staff_ids: string[] }>();
    for (const s of slots) {
      const m = merged.get(s.starts_at);
      if (m) m.staff_ids.push(...s.staff_ids);
      else merged.set(s.starts_at, { ...s, staff_ids: [...s.staff_ids] });
    }
    return {
      date: p.date,
      timezone: branch.timezone,
      services: lines?.map((l) => ({ service_id: l.service_id, name_ar: l.name_ar, name_en: l.name_en, price: l.price.toString(), duration_minutes: l.duration_minutes })) ?? [],
      staff: eligible,
      slots: [...merged.values()].sort((a, b) => a.starts_at.localeCompare(b.starts_at)),
    };
  }
}
