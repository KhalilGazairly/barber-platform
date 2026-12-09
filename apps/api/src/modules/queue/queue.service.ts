import { Injectable } from '@nestjs/common';
import { Prisma, queue_entries, queue_entry_status, queues } from '@prisma/client';
import { ERROR_CODES } from '@barber/shared-types';
import { CustomerJoinQueueInput, JoinQueueInput, UpdateQueueInput } from '@barber/validation';
import { CustomerContext, RequestMeta, TenantContext } from '../../common/auth-context';
import { AppError } from '../../common/errors/app-error';
import { localDate } from '../../common/utils/time';
import { TenantDb, Tx } from '../../database/tenant-db.service';
import { ACTIVE_STATUSES } from '../appointments/booking.engine';
import { AuditService } from '../audit/audit.service';
import { assertBranchAccess } from '../branches/branches.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CatalogService, PricedLine } from '../scheduling/catalog.service';
import { withinWorkingTime } from '../scheduling/engine';
import { QueueEvents } from './queue.events';

export const ACTIVE_ENTRY: queue_entry_status[] = ['waiting', 'called', 'serving'];
/** Appointments starting within this window count toward a barber's expected workload (BR-Q-4). */
const APPOINTMENT_WINDOW_MINUTES = 120;

export type QueueAction = 'call' | 'start' | 'complete' | 'skip' | 'cancel';
export const QUEUE_TRANSITIONS: Record<QueueAction, { from: queue_entry_status[]; to: queue_entry_status; stamp: keyof queue_entries }> = {
  call: { from: ['waiting'], to: 'called', stamp: 'called_at' },
  start: { from: ['waiting', 'called'], to: 'serving', stamp: 'started_at' },
  complete: { from: ['serving'], to: 'completed', stamp: 'completed_at' },
  skip: { from: ['waiting', 'called'], to: 'skipped', stamp: 'skipped_at' },
  cancel: { from: ['waiting', 'called'], to: 'cancelled', stamp: 'cancelled_at' },
};

interface SnapshotLine { service_id: string; name_ar: string; name_en: string | null; price: string; duration_minutes: number }
interface Actor { type: 'user' | 'customer' | 'system'; userId?: string | null }

const ENTRY_INCLUDE = {
  customers: { select: { id: true, full_name: true, phone_normalized: true } },
  staff_queue_entries_salon_id_assigned_staff_idTostaff: { select: { id: true, display_name: true, photo_url: true } },
  staff_queue_entries_salon_id_requested_staff_idTostaff: { select: { id: true, display_name: true } },
} satisfies Prisma.queue_entriesInclude;
type FullEntry = Prisma.queue_entriesGetPayload<{ include: typeof ENTRY_INCLUDE }>;

export function presentEntry(e: FullEntry) {
  const {
    customers, staff_queue_entries_salon_id_assigned_staff_idTostaff: assigned,
    staff_queue_entries_salon_id_requested_staff_idTostaff: requested, ...rest
  } = e;
  return { ...rest, customer: customers, assigned_staff: assigned, requested_staff: requested };
}

/** Customer-facing view: no other customers' data. */
function presentForCustomer(e: FullEntry, ahead: number) {
  const p = presentEntry(e);
  return {
    id: p.id, queue_id: p.queue_id, branch_id: p.branch_id, ticket_number: p.ticket_number, status: p.status,
    services: p.services_snapshot, assignment_type: p.assignment_type, assigned_staff: p.assigned_staff,
    position: p.position, people_ahead: ahead, estimated_wait_minutes: p.estimated_wait_minutes,
    estimated_start_at: p.estimated_start_at, joined_at: p.joined_at,
  };
}

/**
 * Walk-in queue (decision #4: customer choice AND automatic assignment).
 * Mutations of a queue are serialised by a row lock on the queue; positions and
 * ETAs are recomputed inside the same transaction, and realtime events are
 * emitted after commit.
 */
@Injectable()
export class QueueService {
  constructor(
    private readonly db: TenantDb,
    private readonly catalog: CatalogService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
    private readonly events: QueueEvents,
  ) {}

  /* ------------------------------------------------------------------ queues */

  /** Today's queue of a branch (local business date), opened on first use (BR-Q-1). */
  private async todaysQueue(tx: Tx, salonId: string, branchId: string, create: boolean): Promise<queues | null> {
    const branch = await tx.branches.findFirst({ where: { id: branchId, salon_id: salonId } });
    if (!branch) throw AppError.notFound('Branch');
    const queueDate = new Date(`${localDate(new Date(), branch.timezone)}T00:00:00Z`);
    const existing = await tx.queues.findFirst({ where: { branch_id: branchId, queue_date: queueDate } });
    if (existing || !create) return existing;
    if (!branch.is_active) throw AppError.unprocessable(ERROR_CODES.QUEUE_CLOSED, 'Branch is inactive');
    const settings = await tx.salon_settings.findUniqueOrThrow({ where: { salon_id: salonId } });
    await tx.$executeRaw`
      INSERT INTO queues (salon_id, branch_id, queue_date, assignment_mode)
      VALUES (${salonId}::uuid, ${branchId}::uuid, ${queueDate}::date, ${settings.queue_assignment_mode}::queue_assignment_mode)
      ON CONFLICT (branch_id, queue_date) DO NOTHING`;
    return tx.queues.findFirstOrThrow({ where: { branch_id: branchId, queue_date: queueDate } });
  }

  /** Row lock on the queue: serialises ticket numbers, assignment and recalculation. */
  private async lockQueue(tx: Tx, queueId: string): Promise<queues> {
    await tx.$queryRaw`SELECT id::text FROM queues WHERE id = ${queueId}::uuid FOR UPDATE`;
    return tx.queues.findUniqueOrThrow({ where: { id: queueId } });
  }

  private async snapshotQueue(tx: Tx, queue: queues) {
    const entries = await tx.queue_entries.findMany({
      where: { queue_id: queue.id, status: { in: ACTIVE_ENTRY } }, include: ENTRY_INCLUDE, orderBy: { ticket_number: 'asc' },
    });
    const done = await tx.queue_entries.groupBy({ by: ['status'], where: { queue_id: queue.id }, _count: { _all: true } });
    return {
      ...queue,
      counts: Object.fromEntries(done.map((d) => [d.status, d._count._all])),
      entries: entries.map(presentEntry),
    };
  }

  current(ctx: TenantContext, branchId: string) {
    assertBranchAccess(ctx, branchId);
    return this.db.run(ctx.db, async (tx) => {
      const queue = await this.todaysQueue(tx, ctx.salonId, branchId, false);
      if (!queue) return { branch_id: branchId, status: 'not_opened', entries: [], counts: {} };
      return this.snapshotQueue(tx, queue);
    });
  }

  async update(ctx: TenantContext, queueId: string, input: UpdateQueueInput, meta: RequestMeta) {
    const result = await this.db.run(ctx.db, async (tx) => {
      const q = await tx.queues.findFirst({ where: { id: queueId, salon_id: ctx.salonId } });
      if (!q) throw AppError.notFound('Queue');
      assertBranchAccess(ctx, q.branch_id);
      await this.lockQueue(tx, q.id);
      const updated = await tx.queues.update({
        where: { id: q.id },
        data: {
          status: input.status ?? undefined, assignment_mode: input.assignment_mode ?? undefined,
          closed_at: input.status === 'closed' ? new Date() : input.status ? null : undefined,
        },
      });
      await this.event(tx, updated, null, 'queue_updated', { ...input }, { type: 'user', userId: ctx.userId });
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: 'queue.update', entityType: 'queue', entityId: q.id, before: q, after: updated, meta });
      return updated;
    });
    this.events.queueChanged(ctx.salonId, result.branch_id, result.id);
    return result;
  }

  /* ------------------------------------------------------------------- join */

  async joinByStaff(ctx: TenantContext, input: JoinQueueInput, meta: RequestMeta) {
    assertBranchAccess(ctx, input.branch_id);
    const out = await this.db.run(ctx.db, async (tx) => {
      let customerId = input.customer_id ?? null;
      if (input.guest) {
        const existing = await tx.customers.findFirst({ where: { salon_id: ctx.salonId, phone_normalized: input.guest.phone } });
        customerId = existing?.id ?? (await tx.customers.create({
          data: { salon_id: ctx.salonId, full_name: input.guest.full_name, phone_normalized: input.guest.phone, source: 'queue', created_by_user_id: ctx.userId },
        })).id;
      }
      const entry = await this.join(tx, {
        salonId: ctx.salonId, branchId: input.branch_id, customerId: customerId!, serviceIds: input.service_ids,
        requestedStaffId: input.requested_staff_id ?? null, source: 'walk_in', actor: { type: 'user', userId: ctx.userId }, customerFacing: false,
      });
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: 'queue.join', entityType: 'queue_entry', entityId: entry.id, after: entry, meta });
      return entry;
    });
    this.events.queueChanged(ctx.salonId, out.branch_id, out.queue_id);
    return out;
  }

  async joinByCustomer(ctx: CustomerContext, input: CustomerJoinQueueInput) {
    const out = await this.db.run(ctx.db, (tx) =>
      this.join(tx, {
        salonId: ctx.salonId, branchId: input.branch_id, customerId: ctx.customerId, serviceIds: input.service_ids,
        requestedStaffId: input.requested_staff_id ?? null, source: 'customer_app', actor: { type: 'customer' }, customerFacing: true,
      }),
    );
    this.events.queueChanged(ctx.salonId, out.branch_id, out.queue_id);
    return out;
  }

  private async join(
    tx: Tx,
    p: {
      salonId: string; branchId: string; customerId: string; serviceIds: string[]; requestedStaffId: string | null;
      source: 'walk_in' | 'customer_app'; actor: Actor; customerFacing: boolean;
    },
  ) {
    const customer = await tx.customers.findFirst({ where: { id: p.customerId, salon_id: p.salonId, deleted_at: null } });
    if (!customer) throw AppError.unprocessable(ERROR_CODES.NOT_FOUND, 'Customer not found');
    if (customer.status === 'blocked') throw AppError.forbidden('This customer is blocked');

    const q0 = await this.todaysQueue(tx, p.salonId, p.branchId, true);
    const queue = await this.lockQueue(tx, q0!.id);
    if (queue.status !== 'open') throw AppError.unprocessable(ERROR_CODES.QUEUE_CLOSED, 'The queue is not accepting new customers');
    if (p.requestedStaffId && queue.assignment_mode === 'automatic') {
      throw AppError.badRequest('This queue assigns barbers automatically; a barber cannot be requested');
    }
    if (!p.requestedStaffId && queue.assignment_mode === 'customer_choice') {
      throw AppError.badRequest('Choose a barber to join this queue');
    }
    const dup = await tx.queue_entries.findFirst({ where: { queue_id: queue.id, customer_id: p.customerId, status: { in: ACTIVE_ENTRY } } });
    if (dup) throw AppError.conflict(ERROR_CODES.DUPLICATE_QUEUE_ENTRY, 'The customer is already in the queue', { entry_id: dup.id });

    const settings = await tx.salon_settings.findUniqueOrThrow({ where: { salon_id: p.salonId } });
    const branch = await tx.branches.findUniqueOrThrow({ where: { id: p.branchId } });
    let staffId: string;
    let lines: PricedLine[];
    if (p.requestedStaffId) {
      const staff = await tx.staff.findFirst({ where: { id: p.requestedStaffId, salon_id: p.salonId } });
      if (!staff || staff.status !== 'active' || staff.branch_id !== p.branchId) {
        throw AppError.unprocessable(ERROR_CODES.SERVICE_NOT_PROVIDED, 'The barber is not available in this branch');
      }
      lines = await this.catalog.resolveLines(tx, {
        salonId: p.salonId, branchId: p.branchId, staffId: staff.id, serviceIds: p.serviceIds, settings, onlineOnly: p.customerFacing,
      });
      staffId = staff.id;
    } else {
      // validate services exist in branch first (clear error), then pick a barber
      await this.catalog.resolveLines(tx, { salonId: p.salonId, branchId: p.branchId, staffId: null, serviceIds: p.serviceIds, settings, onlineOnly: p.customerFacing });
      staffId = await this.pickBarber(tx, queue, branch.timezone, p.serviceIds);
      lines = await this.catalog.resolveLines(tx, { salonId: p.salonId, branchId: p.branchId, staffId, serviceIds: p.serviceIds, settings });
    }

    const snapshot: SnapshotLine[] = lines.map((l) => ({
      service_id: l.service_id, name_ar: l.name_ar, name_en: l.name_en, price: l.price.toFixed(2), duration_minutes: l.duration_minutes,
    }));
    const ticket = await tx.queues.update({ where: { id: queue.id }, data: { last_ticket_number: { increment: 1 } }, select: { last_ticket_number: true } });
    const entry = await tx.queue_entries.create({
      data: {
        salon_id: p.salonId, queue_id: queue.id, branch_id: p.branchId, customer_id: p.customerId,
        ticket_number: ticket.last_ticket_number, status: 'waiting', source: p.source,
        requested_staff_id: p.requestedStaffId, assigned_staff_id: staffId,
        assignment_type: p.requestedStaffId ? 'customer_choice' : 'automatic',
        services_snapshot: snapshot as unknown as Prisma.InputJsonValue,
        estimated_duration_minutes: lines.reduce((s, l) => s + l.duration_minutes, 0),
        created_by_user_id: p.actor.userId ?? null,
      },
    });
    await this.event(tx, queue, entry.id, 'joined', { assignment_type: entry.assignment_type, assigned_staff_id: staffId }, p.actor);
    await this.recalculate(tx, queue);
    return this.loadEntry(tx, entry.id);
  }

  /**
   * BR-Q-4 automatic assignment: active bookable barbers of the branch, working now,
   * providing every requested service and not on time off; lowest expected workload
   * wins, ties broken by fewest waiting entries then name.
   */
  private async pickBarber(tx: Tx, queue: queues, tz: string, serviceIds: string[]): Promise<string> {
    const eligible = await this.catalog.eligibleStaff(tx, queue.branch_id, serviceIds);
    if (!eligible.length) throw AppError.unprocessable(ERROR_CODES.NO_ELIGIBLE_BARBER, 'No barber provides all selected services in this branch');
    const now = Date.now();
    const ids = eligible.map((e) => e.id);
    const [branchHours, staffHours, timeOff] = await Promise.all([
      this.catalog.branchHours(tx, queue.branch_id),
      this.catalog.staffHours(tx, ids),
      tx.staff_time_off.findMany({ where: { staff_id: { in: ids }, cancelled_at: null, starts_at: { lte: new Date(now) }, ends_at: { gt: new Date(now) } }, select: { staff_id: true } }),
    ]);
    const off = new Set(timeOff.map((t) => t.staff_id));
    const working = eligible.filter((e) => !off.has(e.id) && withinWorkingTime(branchHours, staffHours.get(e.id)!, { start: now, end: now + 60_000 }, tz));
    if (!working.length) throw AppError.unprocessable(ERROR_CODES.NO_ELIGIBLE_BARBER, 'No barber providing these services is working now');
    const load = await this.workloads(tx, queue.id, working.map((w) => w.id), now);
    working.sort((a, b) => {
      const la = load.get(a.id)!, lb = load.get(b.id)!;
      return la.minutes - lb.minutes || la.waiting - lb.waiting || a.display_name.localeCompare(b.display_name);
    });
    return working[0].id;
  }

  /** Expected minutes of work ahead for each barber (serving remainder + queued + upcoming appointments). */
  private async workloads(tx: Tx, queueId: string, staffIds: string[], now: number) {
    const [entries, appts] = await Promise.all([
      tx.queue_entries.findMany({
        where: { queue_id: queueId, assigned_staff_id: { in: staffIds }, status: { in: ACTIVE_ENTRY } },
        select: { assigned_staff_id: true, status: true, started_at: true, estimated_duration_minutes: true },
      }),
      tx.appointments.findMany({
        where: { staff_id: { in: staffIds }, status: { in: ACTIVE_STATUSES }, starts_at: { lt: new Date(now + APPOINTMENT_WINDOW_MINUTES * 60_000) }, blocked_until: { gt: new Date(now) } },
        select: { staff_id: true, starts_at: true, blocked_until: true },
      }),
    ]);
    const m = new Map(staffIds.map((id) => [id, { minutes: 0, waiting: 0 }]));
    for (const e of entries) {
      const w = m.get(e.assigned_staff_id!)!;
      if (e.status === 'serving' && e.started_at) {
        w.minutes += Math.max(0, e.estimated_duration_minutes - (now - e.started_at.getTime()) / 60_000);
      } else {
        w.minutes += e.estimated_duration_minutes;
        w.waiting += 1;
      }
    }
    for (const a of appts) {
      m.get(a.staff_id)!.minutes += (a.blocked_until.getTime() - Math.max(now, a.starts_at.getTime())) / 60_000;
    }
    return m;
  }

  /* -------------------------------------------------------- recalculation */

  /**
   * BR-Q-6: positions (1-based among the barber's waiting/called entries), ETAs that
   * account for the serving customer and upcoming appointments, and deduplicated
   * "turn approaching" notifications.
   */
  async recalculate(tx: Tx, queue: queues): Promise<void> {
    const now = Date.now();
    const entries = await tx.queue_entries.findMany({
      where: { queue_id: queue.id, status: { in: ACTIVE_ENTRY } }, orderBy: { ticket_number: 'asc' },
    });
    const staffIds = [...new Set(entries.map((e) => e.assigned_staff_id).filter((x): x is string => !!x))];
    const appts = staffIds.length
      ? await tx.appointments.findMany({
          where: { staff_id: { in: staffIds }, status: { in: ACTIVE_STATUSES }, blocked_until: { gt: new Date(now) }, starts_at: { lt: new Date(now + 24 * 3_600_000) } },
          select: { staff_id: true, starts_at: true, blocked_until: true }, orderBy: { starts_at: 'asc' },
        })
      : [];
    const settings = await tx.salon_settings.findUniqueOrThrow({ where: { salon_id: queue.salon_id } });
    const salon = await tx.salons.findUniqueOrThrow({ where: { id: queue.salon_id }, select: { name: true } });

    for (const staffId of staffIds) {
      const mine = entries.filter((e) => e.assigned_staff_id === staffId);
      const blocks = appts.filter((a) => a.staff_id === staffId).map((a) => ({ start: a.starts_at.getTime(), end: a.blocked_until.getTime() }));
      let freeAt = now;
      const serving = mine.find((e) => e.status === 'serving');
      if (serving?.started_at) freeAt = Math.max(now, serving.started_at.getTime() + serving.estimated_duration_minutes * 60_000);
      // called entries go first, then waiting in ticket order
      const line = [...mine.filter((e) => e.status === 'called'), ...mine.filter((e) => e.status === 'waiting')];
      for (let i = 0; i < line.length; i++) {
        const e = line[i];
        let start = freeAt;
        for (const b of blocks) {
          if (b.start < start + e.estimated_duration_minutes * 60_000 && b.end > start) start = b.end;
        }
        freeAt = start + e.estimated_duration_minutes * 60_000;
        const position = i + 1;
        const wait = Math.max(0, Math.ceil((start - now) / 60_000));
        const notify = e.status === 'waiting' && !e.turn_notified_at && position <= settings.queue_turn_approaching_threshold;
        if (e.position !== position || e.estimated_wait_minutes !== wait || notify || !e.estimated_start_at || Math.abs(e.estimated_start_at.getTime() - start) >= 60_000) {
          await tx.queue_entries.update({
            where: { id: e.id },
            data: { position, estimated_wait_minutes: wait, estimated_start_at: new Date(start), ...(notify ? { turn_notified_at: new Date() } : {}) },
          });
        }
        if (notify) {
          await this.notifications.enqueue(tx, {
            salonId: queue.salon_id, customerId: e.customer_id, type: 'queue_turn_approaching',
            vars: { salon_name: salon.name, ahead: position - 1, wait }, dedupeKey: `queue-turn:${e.id}`,
            data: { queue_entry_id: e.id, ticket_number: e.ticket_number },
          });
        }
      }
    }
    // entries no longer waiting lose their position
    await tx.queue_entries.updateMany({
      where: { queue_id: queue.id, status: { notIn: ['waiting', 'called'] }, position: { not: null } },
      data: { position: null, estimated_wait_minutes: null },
    });
  }

  /* ----------------------------------------------------------- staff actions */

  private async loadEntry(tx: Tx, id: string) {
    const e = await tx.queue_entries.findFirst({ where: { id }, include: ENTRY_INCLUDE });
    if (!e) throw AppError.notFound('Queue entry');
    return presentEntry(e);
  }

  /** Barbers holding only queue.serve may act on their own entries. */
  private assertCanServe(ctx: TenantContext, entry: queue_entries) {
    assertBranchAccess(ctx, entry.branch_id);
    if (ctx.has('queue.manage')) return;
    if (ctx.has('queue.serve') && ctx.staffId && entry.assigned_staff_id === ctx.staffId) return;
    throw AppError.forbidden('You can only serve customers assigned to you');
  }

  getEntry(ctx: TenantContext, id: string) {
    return this.db.run(ctx.db, async (tx) => {
      const e = await tx.queue_entries.findFirst({ where: { id, salon_id: ctx.salonId } });
      if (!e) throw AppError.notFound('Queue entry');
      assertBranchAccess(ctx, e.branch_id);
      const events = await tx.queue_events.findMany({ where: { queue_entry_id: id }, orderBy: { created_at: 'asc' } });
      return { ...(await this.loadEntry(tx, id)), events };
    });
  }

  async assign(ctx: TenantContext, id: string, staffId: string, meta: RequestMeta) {
    const out = await this.db.run(ctx.db, async (tx) => {
      const e0 = await tx.queue_entries.findFirst({ where: { id, salon_id: ctx.salonId } });
      if (!e0) throw AppError.notFound('Queue entry');
      assertBranchAccess(ctx, e0.branch_id);
      const queue = await this.lockQueue(tx, e0.queue_id);
      const e = await tx.queue_entries.findUniqueOrThrow({ where: { id } });
      if (!['waiting', 'called'].includes(e.status)) {
        throw AppError.unprocessable(ERROR_CODES.INVALID_STATUS_TRANSITION, `Cannot reassign an entry that is ${e.status}`);
      }
      const staff = await tx.staff.findFirst({ where: { id: staffId, salon_id: ctx.salonId } });
      if (!staff || staff.status !== 'active' || staff.branch_id !== e.branch_id) {
        throw AppError.unprocessable(ERROR_CODES.SERVICE_NOT_PROVIDED, 'The barber is not available in this branch');
      }
      const snap = e.services_snapshot as unknown as SnapshotLine[];
      const settings = await tx.salon_settings.findUniqueOrThrow({ where: { salon_id: ctx.salonId } });
      // the new barber must provide every service; durations follow the new barber, prices stay as snapshotted
      const lines = await this.catalog.resolveLines(tx, { salonId: ctx.salonId, branchId: e.branch_id, staffId, serviceIds: snap.map((s) => s.service_id), settings });
      const newSnap = snap.map((s, i) => ({ ...s, duration_minutes: lines[i].duration_minutes }));
      await tx.queue_entries.update({
        where: { id },
        data: {
          assigned_staff_id: staffId, assignment_type: 'manual', status: 'waiting', called_at: null, turn_notified_at: null,
          services_snapshot: newSnap as unknown as Prisma.InputJsonValue,
          estimated_duration_minutes: newSnap.reduce((s, l) => s + l.duration_minutes, 0),
        },
      });
      await this.event(tx, queue, id, 'assigned', { from_staff_id: e.assigned_staff_id, to_staff_id: staffId }, { type: 'user', userId: ctx.userId });
      await this.recalculate(tx, queue);
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: 'queue.assign', entityType: 'queue_entry', entityId: id, before: { assigned_staff_id: e.assigned_staff_id }, after: { assigned_staff_id: staffId }, meta });
      return this.loadEntry(tx, id);
    });
    this.events.queueChanged(ctx.salonId, out.branch_id, out.queue_id);
    return out;
  }

  async transition(ctx: TenantContext, id: string, action: QueueAction, reason: string | undefined, meta: RequestMeta) {
    const out = await this.db.run(ctx.db, async (tx) => {
      const e0 = await tx.queue_entries.findFirst({ where: { id, salon_id: ctx.salonId } });
      if (!e0) throw AppError.notFound('Queue entry');
      this.assertCanServe(ctx, e0);
      const queue = await this.lockQueue(tx, e0.queue_id);
      const entry = await this.applyTransition(tx, queue, id, action, { type: 'user', userId: ctx.userId }, reason);
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: `queue.${action}`, entityType: 'queue_entry', entityId: id, after: { status: entry.status, reason }, meta });
      return entry;
    });
    this.events.queueChanged(ctx.salonId, out.branch_id, out.queue_id);
    this.events.entryChanged(ctx.salonId, out.id);
    return out;
  }

  private async applyTransition(tx: Tx, queue: queues, id: string, action: QueueAction, actor: Actor, reason?: string) {
    const t = QUEUE_TRANSITIONS[action];
    const e = await tx.queue_entries.findUniqueOrThrow({ where: { id } });
    if (!t.from.includes(e.status)) {
      throw AppError.unprocessable(ERROR_CODES.INVALID_STATUS_TRANSITION, `Cannot ${action} an entry that is ${e.status}`);
    }
    if (action === 'start') {
      const busy = await tx.queue_entries.findFirst({ where: { assigned_staff_id: e.assigned_staff_id, status: 'serving' } });
      const inAppt = await tx.appointments.findFirst({ where: { staff_id: e.assigned_staff_id!, status: 'in_progress' } });
      if (busy || inAppt) throw AppError.conflict(ERROR_CODES.CONFLICT, 'The barber is already serving another customer');
    }
    await tx.queue_entries.update({ where: { id }, data: { status: t.to, [t.stamp]: new Date() } });
    await this.event(tx, queue, id, action, reason ? { reason } : {}, actor);
    await this.recalculate(tx, queue);
    return this.loadEntry(tx, id);
  }

  private async event(tx: Tx, queue: queues, entryId: string | null, type: string, payload: Record<string, unknown>, actor: Actor) {
    await tx.queue_events.create({
      data: {
        salon_id: queue.salon_id, queue_id: queue.id, queue_entry_id: entryId, event_type: type,
        payload: payload as Prisma.InputJsonValue, actor_type: actor.type, actor_user_id: actor.userId ?? null,
      },
    });
  }

  /* -------------------------------------------------------- customer views */

  private async customerEntry(tx: Tx, ctx: CustomerContext, id: string) {
    const e = await tx.queue_entries.findFirst({ where: { id, salon_id: ctx.salonId, customer_id: ctx.customerId }, include: ENTRY_INCLUDE });
    if (!e) throw AppError.notFound('Queue entry');
    const ahead = e.assigned_staff_id && ['waiting', 'called'].includes(e.status) ? Math.max(0, (e.position ?? 1) - 1) : 0;
    return presentForCustomer(e, ahead);
  }

  customerActive(ctx: CustomerContext) {
    return this.db.run(ctx.db, async (tx) => {
      const rows = await tx.queue_entries.findMany({
        where: { salon_id: ctx.salonId, customer_id: ctx.customerId, status: { in: ACTIVE_ENTRY } }, select: { id: true }, orderBy: { joined_at: 'desc' },
      });
      return Promise.all(rows.map((r) => this.customerEntry(tx, ctx, r.id)));
    });
  }

  customerGet(ctx: CustomerContext, id: string) {
    return this.db.run(ctx.db, (tx) => this.customerEntry(tx, ctx, id));
  }

  async customerCancel(ctx: CustomerContext, id: string) {
    const out = await this.db.run(ctx.db, async (tx) => {
      const e = await tx.queue_entries.findFirst({ where: { id, salon_id: ctx.salonId, customer_id: ctx.customerId } });
      if (!e) throw AppError.notFound('Queue entry');
      const queue = await this.lockQueue(tx, e.queue_id);
      await this.applyTransition(tx, queue, id, 'cancel', { type: 'customer' }, 'Cancelled by customer');
      return this.customerEntry(tx, ctx, id);
    });
    this.events.queueChanged(ctx.salonId, out.branch_id, out.queue_id);
    this.events.entryChanged(ctx.salonId, out.id);
    return out;
  }

  /** Used by the realtime gateway to authorise subscriptions to an entry. */
  async customerOwnsEntry(ctx: CustomerContext, id: string): Promise<boolean> {
    return this.db.run(ctx.db, async (tx) => !!(await tx.queue_entries.findFirst({ where: { id, customer_id: ctx.customerId }, select: { id: true } })));
  }
}

