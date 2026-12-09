import { TestCtx, createTestApp } from './helpers';
import { Shop, at, customerLogin, futureDate, setupShop } from './fixtures';

describe('Appointment engine (integration)', () => {
  let t: TestCtx;
  let s: Shop;
  const date = futureDate(3);
  const book = (body: Record<string, unknown>) =>
    s.auth(t.http().post('/api/v1/appointments')).send({ branch_id: s.branchId, customer_id: s.customer, ...body });

  beforeAll(async () => { t = await createTestApp(); s = await setupShop(t, 'Booking Shop'); });
  afterAll(async () => { await t.prisma.$disconnect(); await t.app.close(); });

  it('returns availability and books with price/duration snapshots', async () => {
    const av = await s.auth(t.http().get(`/api/v1/appointments/availability?branch_id=${s.branchId}&date=${date}&service_ids=${s.haircut},${s.beard}`)).expect(200);
    expect(av.body.data.slots.length).toBeGreaterThan(10);
    expect(av.body.data.slots[0].starts_at).toBe(at(date, '10:00'));

    const res = await book({ staff_id: s.barber1, service_ids: [s.haircut, s.beard], starts_at: at(date, '10:00') }).expect(201);
    const a = res.body.data;
    expect(a.status).toBe('confirmed');
    expect(a.subtotal).toBe('230');
    // haircut 30 + buffer 10 + beard 20 => ends 11:00; total span 60
    expect(a.ends_at).toBe(at(date, '11:00'));
    expect(a.total_duration_minutes).toBe(60);
    expect(a.items.map((i: { service_name_ar_snapshot: string; price_snapshot: string }) => [i.service_name_ar_snapshot, i.price_snapshot])).toEqual([['قص شعر', '150'], ['ذقن', '80']]);

    // changing the service price later does not change the booked snapshot
    await s.auth(t.http().patch(`/api/v1/services/${s.haircut}`)).send({ default_price: '200' }).expect(200);
    const again = await s.auth(t.http().get(`/api/v1/appointments/${a.id}`)).expect(200);
    expect(again.body.data.items[0].price_snapshot).toBe('150');
    await s.auth(t.http().patch(`/api/v1/services/${s.haircut}`)).send({ default_price: '150' }).expect(200);
  });

  it('prevents overlapping bookings for the same barber', async () => {
    const res = await book({ staff_id: s.barber1, service_ids: [s.beard], starts_at: at(date, '10:30') });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('SLOT_UNAVAILABLE');
    // the other barber is free
    await book({ staff_id: s.barber2, service_ids: [s.beard], starts_at: at(date, '10:30') }).expect(201);
  });

  it('handles concurrent booking requests safely (exactly one wins)', async () => {
    const results = await Promise.all(
      Array.from({ length: 10 }, () => book({ staff_id: s.barber1, service_ids: [s.haircut], starts_at: at(date, '15:00') })),
    );
    const statuses = results.map((r) => r.status).sort();
    expect(statuses.filter((x) => x === 201)).toHaveLength(1);
    expect(statuses.filter((x) => x === 409)).toHaveLength(9);
    const count = await s.auth(t.http().get(`/api/v1/appointments?staff_id=${s.barber1}&from=${at(date, '15:00')}&to=${at(date, '15:30')}`)).expect(200);
    expect(count.body.meta.total).toBe(1);
  });

  it('enforces the database exclusion constraint even if application checks are bypassed', async () => {
    const appt = await t.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.salon_id', ${s.salonId}, true)`;
      return tx.appointments.findFirstOrThrow({ where: { staff_id: s.barber1, starts_at: new Date(at(date, '15:00')) } });
    });
    await expect(t.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.salon_id', ${s.salonId}, true)`;
      return tx.appointments.create({ data: {
        salon_id: s.salonId, branch_id: s.branchId, customer_id: s.customer, staff_id: s.barber1, status: 'confirmed', source: 'business_app',
        starts_at: new Date(at(date, '15:10')), ends_at: new Date(at(date, '15:40')), blocked_until: new Date(at(date, '15:40')),
        total_duration_minutes: 30, subtotal: 0,
      } });
    })).rejects.toThrow(/appointments_no_overlap|exclusion/);
    expect(appt.id).toBeDefined();
  });

  it('validates working hours, service eligibility and booking window', async () => {
    const early = await book({ staff_id: s.barber1, service_ids: [s.haircut], starts_at: at(date, '09:30') });
    expect(early.body.error.code).toBe('OUTSIDE_WORKING_HOURS');
    const late = await book({ staff_id: s.barber1, service_ids: [s.color], starts_at: at(date, '21:30') }); // 60 min > close at 22:00
    expect(late.body.error.code).toBe('OUTSIDE_WORKING_HOURS');
    const notProvided = await book({ staff_id: s.barber2, service_ids: [s.color], starts_at: at(date, '12:00') });
    expect(notProvided.body.error.code).toBe('SERVICE_NOT_PROVIDED');
    const past = await book({ staff_id: s.barber1, service_ids: [s.haircut], starts_at: new Date(Date.now() - 3_600_000).toISOString() });
    expect(past.body.error.code).toBe('BOOKING_NOTICE_VIOLATION');
    const tooFar = await book({ staff_id: s.barber1, service_ids: [s.haircut], starts_at: at(futureDate(60), '12:00') });
    expect(tooFar.body.error.code).toBe('BOOKING_NOTICE_VIOLATION');
  });

  it('auto-assigns an eligible barber when none is chosen', async () => {

    const res = await book({ service_ids: [s.haircut], starts_at: at(date, '15:00') }).expect(201); // barber1 busy at 15:00
    expect(res.body.data.staff_id).toBe(s.barber2);
    // color is only provided by barber1
    const res2 = await book({ service_ids: [s.color], starts_at: at(date, '17:00') }).expect(201);
    expect(res2.body.data.staff_id).toBe(s.barber1);
  });

  it('runs the status machine and records history', async () => {
    const a = (await book({ staff_id: s.barber2, service_ids: [s.beard], starts_at: at(date, '18:00') }).expect(201)).body.data;
    const bad = await s.auth(t.http().post(`/api/v1/appointments/${a.id}/complete`)).send({});
    expect(bad.status).toBe(422);
    expect(bad.body.error.code).toBe('INVALID_STATUS_TRANSITION');
    const early = await s.auth(t.http().post(`/api/v1/appointments/${a.id}/no-show`)).send({});
    expect(early.body.error.code).toBe('INVALID_STATUS_TRANSITION');
    await s.auth(t.http().post(`/api/v1/appointments/${a.id}/check-in`)).send({}).expect(200);
    await s.auth(t.http().post(`/api/v1/appointments/${a.id}/start`)).send({}).expect(200);
    const done = await s.auth(t.http().post(`/api/v1/appointments/${a.id}/complete`)).send({}).expect(200);
    expect(done.body.data.status).toBe('completed');
    expect(done.body.data.status_history.map((h: { to_status: string }) => h.to_status)).toEqual(['confirmed', 'checked_in', 'in_progress', 'completed']);
    const cancel = await s.auth(t.http().post(`/api/v1/appointments/${a.id}/cancel`)).send({});
    expect(cancel.status).toBe(422);
  });

  it('releases the slot on cancellation and keeps it in history', async () => {
    const a = (await book({ staff_id: s.barber2, service_ids: [s.beard], starts_at: at(date, '19:00') }).expect(201)).body.data;
    await s.auth(t.http().post(`/api/v1/appointments/${a.id}/cancel`)).send({ reason: 'customer called' }).expect(200);
    await book({ staff_id: s.barber2, service_ids: [s.beard], starts_at: at(date, '19:00') }).expect(201);
    const old = await s.auth(t.http().get(`/api/v1/appointments/${a.id}`)).expect(200);
    expect(old.body.data).toMatchObject({ status: 'cancelled', cancelled_by: 'user', cancellation_reason: 'customer called' });
  });

  it('reschedules with full validation and history', async () => {
    const a = (await book({ staff_id: s.barber2, service_ids: [s.haircut], starts_at: at(date, '13:00') }).expect(201)).body.data;
    const clash = await s.auth(t.http().patch(`/api/v1/appointments/${a.id}`)).send({ starts_at: at(date, '19:00') });
    expect(clash.status).toBe(409);
    const moved = await s.auth(t.http().patch(`/api/v1/appointments/${a.id}`)).send({ starts_at: at(date, '13:30'), reason: 'late' }).expect(200);
    expect(moved.body.data.starts_at).toBe(at(date, '13:30'));
    expect(moved.body.data.reschedule_history).toHaveLength(1);
    // moving onto its own previous slot range does not self-conflict
    await s.auth(t.http().patch(`/api/v1/appointments/${a.id}`)).send({ starts_at: at(date, '13:15') }).expect(200);
  });

  it('enqueues confirmation and reminder notifications without duplicates', async () => {
    const a = (await book({ staff_id: s.barber1, service_ids: [s.beard], starts_at: at(date, '20:00') }).expect(201)).body.data;
    const rows = await t.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.salon_id', ${s.salonId}, true)`;
      return tx.notifications.findMany({ where: { dedupe_key: { startsWith: `appt:${a.id}` } } });
    });
    expect(rows.map((r) => r.type).sort()).toEqual(['booking_confirmed', 'booking_reminder']);
    expect(rows.find((r) => r.type === 'booking_reminder')!.status).toBe('scheduled');
    expect(rows.find((r) => r.type === 'booking_confirmed')!.body).toContain('Ahmed');
  });

  describe('customer app', () => {
    it('books, lists and cancels within the rules; cannot see other customers', async () => {
      const c = await customerLogin(t, s.salonId);
      const other = await customerLogin(t, s.salonId);
      const av = await t.http().get(`/api/v1/public/salons/${s.salonId}/availability?branch_id=${s.branchId}&date=${date}&service_ids=${s.haircut}`).expect(200);
      const slot = av.body.data.slots.find((x: { starts_at: string }) => x.starts_at === at(date, '12:00'));
      expect(slot).toBeDefined();
      const booked = await c.auth(t.http().post('/api/v1/customer/appointments')).send({ branch_id: s.branchId, service_ids: [s.haircut], starts_at: at(date, '12:00') }).expect(201);
      expect(booked.body.data.source).toBe('customer_app');
      const mine = await c.auth(t.http().get('/api/v1/customer/appointments')).expect(200);
      expect(mine.body.data.map((x: { id: string }) => x.id)).toContain(booked.body.data.id);
      await other.auth(t.http().get(`/api/v1/customer/appointments/${booked.body.data.id}`)).expect(404);
      await other.auth(t.http().post(`/api/v1/customer/appointments/${booked.body.data.id}/cancel`)).send({}).expect(404);
      const cancelled = await c.auth(t.http().post(`/api/v1/customer/appointments/${booked.body.data.id}/cancel`)).send({ reason: 'busy' }).expect(200);
      expect(cancelled.body.data.status).toBe('cancelled');
    });

    it('enforces minimum notice for customer bookings', async () => {
      const c = await customerLogin(t, s.salonId);
      const soon = new Date(Date.now() + 10 * 60_000);
      soon.setUTCSeconds(0, 0);
      const res = await c.auth(t.http().post('/api/v1/customer/appointments')).send({ branch_id: s.branchId, service_ids: [s.haircut], starts_at: soon.toISOString() });
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('BOOKING_NOTICE_VIOLATION');
    });

    it('customer tokens are bound to one salon (local accounts)', async () => {
      const other = await setupShop(t, 'Other Shop');
      const c = await customerLogin(t, s.salonId);
      // same phone becomes a separate customer in the other salon
      const c2 = await customerLogin(t, other.salonId, c.phone, 'Same Person');
      expect(c2.customerId).not.toBe(c.customerId);
      const res = await c.auth(t.http().post('/api/v1/customer/appointments')).send({ branch_id: other.branchId, service_ids: [other.haircut], starts_at: at(date, '12:00') });
      expect(res.status).toBe(422); // other salon's branch does not exist inside this salon's context
      // customer tokens cannot call business endpoints
      await t.http().get('/api/v1/customers').set('Authorization', `Bearer ${c.token}`).set('X-Salon-Id', s.salonId).expect(401);
    });
  });
});
