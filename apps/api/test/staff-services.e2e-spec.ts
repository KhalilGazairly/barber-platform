import { TestCtx, createTestApp } from './helpers';
import { Shop, at, futureDate, setupShop } from './fixtures';

describe('Staff, working hours & services (integration)', () => {
  let t: TestCtx;
  let s: Shop;
  beforeAll(async () => { t = await createTestApp(); s = await setupShop(t, 'Staff Shop'); });
  afterAll(async () => { await t.prisma.$disconnect(); await t.app.close(); });

  it('lists staff with their services and branch', async () => {
    const res = await s.auth(t.http().get('/api/v1/staff')).expect(200);
    expect(res.body.data).toHaveLength(2);
    expect(res.body.data.every((x: { branch_id: string }) => x.branch_id === s.branchId)).toBe(true);
    const filtered = await s.auth(t.http().get(`/api/v1/staff?service_id=${s.color}`)).expect(200);
    expect(filtered.body.data.map((x: { id: string }) => x.id)).toEqual([s.barber1]);
  });

  it('rejects barber hours outside branch hours', async () => {
    const res = await s.auth(t.http().put(`/api/v1/staff/${s.barber1}/working-hours`)).send({
      working_hours: [{ day_of_week: 1, start_minute: 540, end_minute: 1200 }], // 09:00 < branch 10:00
    });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('OUTSIDE_WORKING_HOURS');
  });

  it('supports multiple working periods per day', async () => {
    const res = await s.auth(t.http().put(`/api/v1/staff/${s.barber2}/working-hours`)).send({
      working_hours: [
        ...Array.from({ length: 7 }, (_, d) => ({ day_of_week: d, start_minute: 600, end_minute: 840 })),
        ...Array.from({ length: 7 }, (_, d) => ({ day_of_week: d, start_minute: 960, end_minute: 1320 })),
      ],
    }).expect(200);
    expect(res.body.data.working_hours).toHaveLength(14);
  });

  it('applies branch-specific price and availability', async () => {
    await s.auth(t.http().put(`/api/v1/branches/${s.branchId}/services`)).send({
      services: [{ service_id: s.haircut, price: '175.00', duration_minutes: 40 }, { service_id: s.color, is_available: false }],
    }).expect(200);
    const res = await s.auth(t.http().get(`/api/v1/services?branch_id=${s.branchId}`)).expect(200);
    const haircut = res.body.data.find((x: { id: string }) => x.id === s.haircut);
    expect(haircut).toMatchObject({ effective_price: '175', effective_duration_minutes: 40, is_available_in_branch: true });
    expect(res.body.data.find((x: { id: string }) => x.id === s.color).is_available_in_branch).toBe(false);
    await s.auth(t.http().put(`/api/v1/branches/${s.branchId}/services`)).send({ services: [] }).expect(200);
  });

  it('records time off and blocks it in the schedule', async () => {
    const date = futureDate(4);
    await s.auth(t.http().post(`/api/v1/staff/${s.barber1}/time-off`)).send({ type: 'personal', starts_at: at(date, '10:00'), ends_at: at(date, '14:00') }).expect(201);
    const sched = await s.auth(t.http().get(`/api/v1/staff/${s.barber1}/schedule?from=${date}&to=${date}`)).expect(200);
    expect(sched.body.data.time_off).toHaveLength(1);
    const booking = await s.auth(t.http().post('/api/v1/appointments')).send({
      branch_id: s.branchId, staff_id: s.barber1, customer_id: s.customer, service_ids: [s.haircut], starts_at: at(date, '11:00'),
    });
    expect(booking.status).toBe(409);
    expect(booking.body.error.code).toBe('SLOT_UNAVAILABLE');
  });

  it('transfers a barber to another branch preserving history (single active branch)', async () => {
    await s.auth(t.http().post('/api/v1/platform/subscriptions')).send({ plan_code: 'pro' }).expect(201);
    const b2 = (await s.auth(t.http().post('/api/v1/branches')).send({ name: 'Maadi', working_hours: Array.from({ length: 7 }, (_, d) => ({ day_of_week: d, start_minute: 720, end_minute: 1440 })) }).expect(201)).body.data.id;

    // a future appointment blocks the transfer
    const date = futureDate(5);
    const appt = await s.auth(t.http().post('/api/v1/appointments')).send({
      branch_id: s.branchId, staff_id: s.barber2, customer_id: s.customer, service_ids: [s.beard], starts_at: at(date, '11:00'),
    }).expect(201);
    const blocked = await s.auth(t.http().post(`/api/v1/staff/${s.barber2}/transfer`)).send({ branch_id: b2 });
    expect(blocked.status).toBe(409);
    await s.auth(t.http().post(`/api/v1/appointments/${appt.body.data.id}/cancel`)).send({ reason: 'transfer' }).expect(200);

    const moved = await s.auth(t.http().post(`/api/v1/staff/${s.barber2}/transfer`)).send({ branch_id: b2, reason: 'needed in Maadi' }).expect(201);
    expect(moved.body.data.branch_id).toBe(b2);
    expect(moved.body.data.working_hours).toEqual([]);
    expect(moved.body.data.branch_history).toHaveLength(2);
    expect(moved.body.data.branch_history.filter((h: { ended_at: string | null }) => h.ended_at === null)).toHaveLength(1);
    // historical appointment keeps its original branch
    const old = await s.auth(t.http().get(`/api/v1/appointments/${appt.body.data.id}`)).expect(200);
    expect(old.body.data.branch_id).toBe(s.branchId);
    // the barber can no longer be booked in the old branch
    const res = await s.auth(t.http().post('/api/v1/appointments')).send({
      branch_id: s.branchId, staff_id: s.barber2, customer_id: s.customer, service_ids: [s.beard], starts_at: at(date, '12:00'),
    });
    expect(res.status).toBe(422);
  });

  it('enforces the staff plan limit', async () => {
    const shop = await setupShop(t, 'Limit Shop'); // starter: 5 staff, 2 used
    for (let i = 0; i < 3; i++) {
      await shop.auth(t.http().post('/api/v1/staff')).send({ display_name: `Extra ${i}`, branch_id: shop.branchId }).expect(201);
    }
    const res = await shop.auth(t.http().post('/api/v1/staff')).send({ display_name: 'One too many', branch_id: shop.branchId });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('PLAN_LIMIT_REACHED');
  });
});
