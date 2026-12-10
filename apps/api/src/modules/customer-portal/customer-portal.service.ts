import { Inject, Injectable } from '@nestjs/common';
import { ApiEnv } from '@barber/configuration';
import { ERROR_CODES } from '@barber/shared-types';
import {
  AvailabilityQuery, CustomerBookingInput, CustomerSendOtpInput, CustomerVerifyOtpInput, DirectoryQuery,
  RegisterDeviceInput, RescheduleAppointmentInput, SetConsentsInput, UpdateCustomerProfileInput,
} from '@barber/validation';
import { CustomerContext, RequestMeta } from '../../common/auth-context';
import { AppError } from '../../common/errors/app-error';
import { ENV } from '../../config/env';
import { TenantDb } from '../../database/tenant-db.service';
import { APPOINTMENT_INCLUDE, AppointmentsService, presentAppointment } from '../appointments/appointments.service';
import { BookingEngine } from '../appointments/booking.engine';
import { AuditService } from '../audit/audit.service';
import { OtpService } from '../auth/otp.service';
import { TokenService } from '../auth/token.service';
import { currentConsents, customerStats, loyaltySummary, recordConsents } from '../customers/customers.service';
import { NotificationsService } from '../notifications/notifications.service';

const PREF_FIELDS = ['preferred_staff_id', 'favorite_haircut', 'operational_push_enabled', 'operational_sms_enabled'];

/**
 * Customer-facing operations. Customers are LOCAL to a salon (decision #1):
 * every token, query and write is bound to the salon in the token.
 */
@Injectable()
export class CustomerPortalService {
  constructor(
    private readonly db: TenantDb,
    private readonly otp: OtpService,
    private readonly tokens: TokenService,
    private readonly engine: BookingEngine,
    private readonly appointments: AppointmentsService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
    @Inject(ENV) private readonly env: ApiEnv,
  ) {}

  /** Public endpoints may open a salon context only for active, subscribed salons. */
  async assertPublicSalon(salonId: string): Promise<void> {
    const rows = await this.db.global.$queryRaw<{ ok: boolean }[]>`SELECT public_salon_is_open(${salonId}::uuid) AS ok`;
    if (!rows[0]?.ok) throw AppError.notFound('Salon');
  }

  /* ------------------------------------------------------------ public discovery */

  async directory(q: DirectoryQuery) {
    const rows = await this.db.global.$queryRaw<Record<string, unknown>[]>`
      SELECT * FROM public_salon_directory(${q.search ?? null}::text, ${q.page_size}::int, ${(q.page - 1) * q.page_size}::int)`;
    return rows.map((r) => ({ ...r, branch_count: Number(r.branch_count) }));
  }

  async salonProfile(salonId: string) {
    await this.assertPublicSalon(salonId);
    return this.db.run({ salonId }, async (tx) => {
      const salon = await tx.salons.findUniqueOrThrow({
        where: { id: salonId },
        select: { id: true, name: true, slug: true, description: true, logo_url: true, phone_normalized: true, default_language: true, currency: true },
      });
      const branches = await tx.branches.findMany({
        where: { salon_id: salonId, is_active: true },
        select: { id: true, name: true, address_line: true, city: true, governorate: true, latitude: true, longitude: true, phone_normalized: true, timezone: true, branch_working_hours: { select: { day_of_week: true, start_minute: true, end_minute: true } } },
        orderBy: { created_at: 'asc' },
      });
      const settings = await tx.salon_settings.findUniqueOrThrow({ where: { salon_id: salonId } });
      const rating = await tx.reviews.aggregate({ where: { salon_id: salonId, is_published: true }, _avg: { rating: true }, _count: { _all: true } });
      return {
        ...salon,
        branches: branches.map(({ branch_working_hours, ...b }) => ({ ...b, working_hours: branch_working_hours })),
        allow_online_booking: settings.allow_online_booking,
        queue_assignment_mode: settings.queue_assignment_mode,
        cancellation_notice_minutes: settings.cancellation_notice_minutes,
        rating: { average: rating._avg.rating ? Number(rating._avg.rating.toFixed(2)) : null, count: rating._count._all },
      };
    });
  }

  async services(salonId: string, branchId?: string) {
    await this.assertPublicSalon(salonId);
    return this.db.run({ salonId }, async (tx) => {
      const rows = await tx.services.findMany({
        where: { salon_id: salonId, is_active: true, is_bookable_online: true },
        include: { branch_services: branchId ? { where: { branch_id: branchId } } : false, service_categories: { select: { id: true, name_ar: true, name_en: true } } },
        orderBy: [{ sort_order: 'asc' }, { name_ar: 'asc' }],
      });
      return rows
        .map((s) => {
          const bs = branchId ? s.branch_services[0] : undefined;
          return {
            id: s.id, name_ar: s.name_ar, name_en: s.name_en, description: s.description, category: s.service_categories,
            price: (bs?.price ?? s.default_price).toString(), duration_minutes: bs?.duration_minutes ?? s.default_duration_minutes,
            available: bs ? bs.is_available : true,
          };
        })
        .filter((s) => s.available);
    });
  }

  async staff(salonId: string, branchId?: string) {
    await this.assertPublicSalon(salonId);
    return this.db.run({ salonId }, (tx) =>
      tx.staff.findMany({
        where: { salon_id: salonId, status: 'active', is_bookable: true, ...(branchId ? { branch_id: branchId } : {}) },
        select: { id: true, display_name: true, title: true, bio: true, photo_url: true, branch_id: true, staff_services: { select: { service_id: true } } },
        orderBy: { display_name: 'asc' },
      }),
    ).then((rows) => rows.map(({ staff_services, ...s }) => ({ ...s, service_ids: staff_services.map((x) => x.service_id) })));
  }

  async publicAvailability(salonId: string, q: AvailabilityQuery, customerId?: string) {
    await this.assertPublicSalon(salonId);
    return this.db.run({ salonId, customerId }, (tx) =>
      this.engine.availability(tx, { salonId, branchId: q.branch_id, date: q.date, serviceIds: q.service_ids, staffId: q.staff_id, customerFacing: true, customerId }),
    );
  }

  /* ------------------------------------------------------------ auth */

  async sendOtp(input: CustomerSendOtpInput, meta: RequestMeta) {
    await this.assertPublicSalon(input.salon_id);
    const code = await this.db.run({ salonId: input.salon_id }, (tx) => this.otp.sendCustomerOtp(tx, input.salon_id, input.phone, meta.ip));
    await this.otp.deliverCustomerOtp(input.phone, code);
    // Demo servers have no SMS gateway: the app shows the code it would have texted.
    return { sent: true, expires_in_seconds: 300, ...(this.env.DEMO_MODE ? { demo_code: code } : {}) };
  }

  async verifyOtp(input: CustomerVerifyOtpInput, meta: RequestMeta) {
    await this.assertPublicSalon(input.salon_id);
    const salonId = input.salon_id;
    const result = await this.db.run({ salonId }, async (tx) => {
      let customer = await tx.customers.findFirst({ where: { salon_id: salonId, phone_normalized: input.phone } });
      // A new customer without a name: check the code but keep it valid, so the app can
      // send it again together with the name. NAME_REQUIRED is only revealed for a correct
      // code, so it cannot be used to probe which phones are customers of the salon.
      const needsName = !customer && !input.full_name;
      const err = await this.otp.verifyCustomerOtp(tx, salonId, input.phone, input.code, !needsName);
      if (err) return { error: err };
      let isNew = false;
      if (!customer) {
        if (needsName || !input.full_name) return { error: 'NAME_REQUIRED' };
        customer = await tx.customers.create({
          data: {
            salon_id: salonId, phone_normalized: input.phone, full_name: input.full_name, source: 'customer_app',
            preferred_language: input.preferred_language ?? 'ar', phone_verified_at: new Date(),
          },
        });
        await tx.customer_preferences.create({ data: { salon_id: salonId, customer_id: customer.id } });
        isNew = true;
      } else if (!customer.phone_verified_at) {
        customer = await tx.customers.update({ where: { id: customer.id }, data: { phone_verified_at: new Date() } });
      }
      if (customer.deleted_at || customer.status === 'blocked') return { error: 'BLOCKED' };
      const { session_id: _s, ...tokens } = await this.tokens.createCustomerSession(tx, salonId, customer.id, meta);
      return { customer, tokens, isNew };
    });
    if ('error' in result) {
      if (result.error === 'NAME_REQUIRED') {
        // The code is still valid: the app retries verify-otp with the same code and full_name.
        throw AppError.unprocessable('NAME_REQUIRED', 'New customer: send the same code again together with full_name');
      }
      if (result.error === 'BLOCKED') throw AppError.forbidden('This account cannot sign in to this salon');
      throw AppError.unprocessable(String(result.error), 'Invalid or expired code');
    }
    return { customer: result.customer, tokens: result.tokens, is_new: result.isNew, salon_id: salonId };
  }

  refresh(salonId: string, refreshToken: string, meta: RequestMeta) {
    return this.tokens.rotateCustomerSession(salonId, refreshToken, meta);
  }

  async logout(ctx: CustomerContext, sessionId: string) {
    await this.db.run(ctx.db, async (tx) => {
      const s = await tx.customer_sessions.findFirst({ where: { id: sessionId } });
      if (s) await tx.customer_sessions.updateMany({ where: { family_id: s.family_id, revoked_at: null }, data: { revoked_at: new Date(), revoked_reason: 'logout' } });
    });
    return { logged_out: true };
  }

  /* ------------------------------------------------------------ profile */

  me(ctx: CustomerContext) {
    return this.db.run(ctx.db, async (tx) => {
      const c = await tx.customers.findFirstOrThrow({ where: { id: ctx.customerId }, include: { customer_preferences: true } });
      const { customer_preferences, ...rest } = c;
      return {
        ...rest,
        preferences: customer_preferences,
        consents: await currentConsents(tx, ctx.salonId, ctx.customerId),
        stats: await customerStats(tx, ctx.salonId, ctx.customerId),
      };
    });
  }

  async updateMe(ctx: CustomerContext, input: UpdateCustomerProfileInput) {
    await this.db.run(ctx.db, async (tx) => {
      const prefs: Record<string, unknown> = {};
      const core: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(input)) {
        if (PREF_FIELDS.includes(k)) prefs[k] = v;
        else if (k === 'birth_date') core.birth_date = v ? new Date(v as string) : null;
        else core[k] = v;
      }
      if (prefs.preferred_staff_id) {
        const s = await tx.staff.findFirst({ where: { id: prefs.preferred_staff_id as string, status: 'active' } });
        if (!s) throw AppError.unprocessable(ERROR_CODES.NOT_FOUND, 'Barber not found');
      }
      if (Object.keys(core).length) await tx.customers.update({ where: { id: ctx.customerId }, data: core });
      if (Object.keys(prefs).length) {
        await tx.customer_preferences.upsert({
          where: { salon_id_customer_id: { salon_id: ctx.salonId, customer_id: ctx.customerId } },
          create: { salon_id: ctx.salonId, customer_id: ctx.customerId, ...prefs },
          update: prefs,
        });
      }
    });
    return this.me(ctx);
  }

  setConsents(ctx: CustomerContext, input: SetConsentsInput) {
    return this.db.run(ctx.db, (tx) => recordConsents(tx, ctx.salonId, ctx.customerId, input, 'customer_app'));
  }

  registerDevice(ctx: CustomerContext, input: RegisterDeviceInput) {
    return this.db.run(ctx.db, (tx) =>
      tx.customer_devices.upsert({
        where: { salon_id_fcm_token: { salon_id: ctx.salonId, fcm_token: input.fcm_token } },
        create: { salon_id: ctx.salonId, customer_id: ctx.customerId, fcm_token: input.fcm_token, platform: input.platform },
        update: { customer_id: ctx.customerId, platform: input.platform, last_seen_at: new Date(), revoked_at: null },
      }),
    );
  }

  notificationsList(ctx: CustomerContext) {
    return this.db.run(ctx.db, (tx) => this.notifications.listForCustomer(tx, ctx.salonId, ctx.customerId));
  }

  loyalty(ctx: CustomerContext) {
    return this.db.run(ctx.db, async (tx) => {
      const [summary, program, rewards] = await Promise.all([
        loyaltySummary(tx, ctx.salonId, ctx.customerId),
        tx.loyalty_programs.findUnique({ where: { salon_id: ctx.salonId } }),
        tx.rewards.findMany({ where: { salon_id: ctx.salonId, is_active: true }, orderBy: { points_cost: 'asc' } }),
      ]);
      return { ...summary, program, rewards };
    });
  }

  /* ------------------------------------------------------------ bookings */

  myAppointments(ctx: CustomerContext, scope: 'upcoming' | 'past') {
    return this.db.run(ctx.db, async (tx) => {
      const now = new Date();
      const rows = await tx.appointments.findMany({
        where: {
          salon_id: ctx.salonId, customer_id: ctx.customerId,
          ...(scope === 'upcoming'
            ? { status: { in: ['pending', 'confirmed', 'checked_in', 'in_progress'] }, ends_at: { gte: now } }
            : { OR: [{ status: { in: ['completed', 'cancelled', 'no_show'] } }, { ends_at: { lt: now } }] }),
        },
        include: { ...APPOINTMENT_INCLUDE, reviews: { select: { id: true, rating: true } } },
        orderBy: { starts_at: scope === 'upcoming' ? 'asc' : 'desc' },
        take: 100,
      });
      return rows.map(({ reviews, ...a }) => ({ ...presentAppointment(a), review: reviews }));
    });
  }

  async book(ctx: CustomerContext, input: CustomerBookingInput) {
    const id = await this.db.run(ctx.db, async (tx) => {
      const appt = await this.engine.book(tx, {
        salonId: ctx.salonId, branchId: input.branch_id, staffId: input.staff_id, serviceIds: input.service_ids,
        startsAt: new Date(input.starts_at), customerId: ctx.customerId, source: 'customer_app',
        actor: { type: 'customer', customerId: ctx.customerId }, customerNote: input.customer_note, customerFacing: true,
      });
      await this.appointments.afterBooked(tx, appt);
      await this.audit.log(tx, { salonId: ctx.salonId, actorCustomerId: ctx.customerId, action: 'appointment.booked_by_customer', entityType: 'appointment', entityId: appt.id, after: appt });
      return appt.id;
    });
    return this.getMine(ctx, id);
  }

  getMine(ctx: CustomerContext, id: string) {
    return this.db.run(ctx.db, async (tx) => {
      const a = await tx.appointments.findFirst({ where: { id, salon_id: ctx.salonId, customer_id: ctx.customerId }, include: APPOINTMENT_INCLUDE });
      if (!a) throw AppError.notFound('Appointment');
      return presentAppointment(a);
    });
  }

  async cancelMine(ctx: CustomerContext, id: string, reason?: string) {
    await this.db.run(ctx.db, async (tx) => {
      const appt = await tx.appointments.findFirst({ where: { id, salon_id: ctx.salonId, customer_id: ctx.customerId } });
      if (!appt) throw AppError.notFound('Appointment');
      const settings = await tx.salon_settings.findUniqueOrThrow({ where: { salon_id: ctx.salonId } });
      if (appt.starts_at.getTime() - Date.now() < settings.cancellation_notice_minutes * 60_000) {
        throw AppError.unprocessable(ERROR_CODES.BOOKING_NOTICE_VIOLATION, `Bookings can be cancelled up to ${settings.cancellation_notice_minutes} minutes before the start. Please call the salon.`);
      }
      await this.appointments.applyTransition(tx, appt, 'cancel', { type: 'customer', customerId: ctx.customerId }, reason);
    });
    return this.getMine(ctx, id);
  }

  async rescheduleMine(ctx: CustomerContext, id: string, input: RescheduleAppointmentInput) {
    await this.db.run(ctx.db, async (tx) => {
      const appt = await tx.appointments.findFirst({ where: { id, salon_id: ctx.salonId, customer_id: ctx.customerId } });
      if (!appt) throw AppError.notFound('Appointment');
      const settings = await tx.salon_settings.findUniqueOrThrow({ where: { salon_id: ctx.salonId } });
      if (appt.starts_at.getTime() - Date.now() < settings.cancellation_notice_minutes * 60_000) {
        throw AppError.unprocessable(ERROR_CODES.BOOKING_NOTICE_VIOLATION, 'Too late to reschedule online. Please call the salon.');
      }
      await this.engine.reschedule(tx, ctx.salonId, id, { startsAt: input.starts_at ? new Date(input.starts_at) : undefined, staffId: input.staff_id }, { type: 'customer', customerId: ctx.customerId }, true, input.reason);
    });
    return this.getMine(ctx, id);
  }
}
