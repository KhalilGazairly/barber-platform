import { TestCtx, asSalon, bearer, createTestApp, lastOtp, nextPhone, registerSalon } from './helpers';
import { Shop, TZ, at, futureDate, setupShop } from './fixtures';
import { addDays, localDate } from '../src/common/utils/time';

/** Barber logins (staff ↔ user link), password reset, and commission summary / payouts. */
describe('Team accounts and commission payouts (integration)', () => {
  let t: TestCtx;
  let s: Shop;
  const today = localDate(new Date(), TZ);
  const post = (path: string, body: Record<string, unknown> = {}) => s.auth(t.http().post(`/api/v1${path}`)).send(body);
  const get = (path: string) => s.auth(t.http().get(`/api/v1${path}`));
  const barberPhone = nextPhone();
  let barberToken = '';
  const asBarber = (r: import('supertest').Test) => bearer(barberToken, s.salonId)(r);

  beforeAll(async () => {
    t = await createTestApp();
    s = await setupShop(t, 'Team Shop');
    await post('/commission-rules', { calculation_type: 'percentage', value: '40', effective_from: addDays(today, -10) }).expect(201);
  });
  afterAll(async () => { await t.prisma.$disconnect(); await t.app.close(); });

  it('gives a barber a login limited to their branch and returns the temporary password once', async () => {
    const res = (await post(`/staff/${s.barber1}/account`, { phone: barberPhone }).expect(201)).body.data;
    expect(res.role).toBe('BARBER');
    expect(res.temporary_password).toMatch(/.{8,}/);
    const acct = (await get(`/staff/${s.barber1}/account`).expect(200)).body.data;
    expect(acct).toMatchObject({ role: 'BARBER', is_active: true, phone: barberPhone });

    const login = (await t.http().post('/api/v1/auth/login').send({ phone: barberPhone, password: res.temporary_password }).expect(200)).body.data;
    barberToken = login.tokens.access_token;
    const me = (await asBarber(t.http().get('/api/v1/salons/current')).expect(200)).body.data;
    expect(me).toMatchObject({ my_role: 'BARBER', my_staff_id: s.barber1, my_branch_id: s.branchId });

    const audit: unknown[] = await asSalon(t, s.salonId, (tx) => tx.audit_logs.findMany({ where: { entity_id: s.barber1, action: 'staff.account_linked' } }));
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit[0])).not.toContain(res.temporary_password);
  });

  it('refuses a second link and a phone already linked to another barber', async () => {
    expect((await post(`/staff/${s.barber1}/account`, { phone: nextPhone() })).status).toBe(409);
    expect((await post(`/staff/${s.barber2}/account`, { phone: barberPhone })).status).toBe(409);
  });

  it('links an owner who also cuts hair without changing their role', async () => {
    const res = (await post(`/staff/${s.barber2}/account`, { phone: s.phone }).expect(201)).body.data;
    expect(res).toMatchObject({ role: 'OWNER', user_id: s.userId });
    expect(res.temporary_password).toBeUndefined();
    const me = (await get('/salons/current').expect(200)).body.data;
    expect(me).toMatchObject({ my_role: 'OWNER', my_staff_id: s.barber2, my_branch_id: null });
    // the owner cannot unlink themselves (and their membership is never deactivated by it)
    expect((await s.auth(t.http().delete(`/api/v1/staff/${s.barber2}/account`))).status).toBe(403);
  });

  it('lets a member set their own password with a phone code', async () => {
    await t.http().post('/api/v1/auth/send-otp').send({ phone: barberPhone, purpose: 'reset_password' }).expect(200);
    const v = (await t.http().post('/api/v1/auth/verify-otp').send({ phone: barberPhone, purpose: 'reset_password', code: lastOtp(t, barberPhone) }).expect(200)).body.data;
    await t.http().post('/api/v1/auth/reset-password').send({ phone: barberPhone, phone_verification_token: v.verification_token, new_password: 'Barber-own-pass1' }).expect(200);
    const login = (await t.http().post('/api/v1/auth/login').send({ phone: barberPhone, password: 'Barber-own-pass1' }).expect(200)).body.data;
    barberToken = login.tokens.access_token;
  });

  it('a barber sees only their own appointments', async () => {
    const day = futureDate(4);
    const mk = (staff_id: string, time: string) => post('/appointments', { branch_id: s.branchId, customer_id: s.customer, staff_id, service_ids: [s.beard], starts_at: at(day, time) }).expect(201);
    await mk(s.barber1, '12:00');
    await mk(s.barber2, '12:00');
    const range = `from=${encodeURIComponent(at(day, '00:00'))}&to=${encodeURIComponent(at(day, '23:59'))}`;
    const all = (await get(`/appointments?${range}`).expect(200)).body.data;
    expect(all).toHaveLength(2);
    const own = (await asBarber(t.http().get(`/api/v1/appointments?${range}`)).expect(200)).body.data;
    expect(own.map((a: { staff_id: string }) => a.staff_id)).toEqual([s.barber1]);
  });

  it('summarises unpaid commission per barber and settles it with a payout', async () => {
    const sale = async (staff_id: string, service_id: string) => {
      const inv = (await post('/invoices', { branch_id: s.branchId, items: [{ item_type: 'service', service_id, staff_id }] }).expect(201)).body.data;
      await post(`/invoices/${inv.id}/issue`).expect(200);
      await post(`/invoices/${inv.id}/payments`, { method: 'cash', amount: inv.total }).expect(201);
    };
    await sale(s.barber1, s.haircut); // 150 → 60
    await sale(s.barber1, s.beard); // 80 → 32
    await sale(s.barber2, s.beard); // 80 → 32

    const sum1 = (await get(`/commissions/summary?from=${today}&to=${today}`).expect(200)).body.data;
    const row = (id: string, d = sum1) => d.staff.find((x: { staff: { id: string } }) => x.staff.id === id);
    expect(row(s.barber1)).toMatchObject({ services: 2, totals: { net: '92.00', paid_out: '0.00', unpaid: '92.00' } });
    expect(row(s.barber2).totals.unpaid).toBe('32.00');
    expect(sum1.totals.unpaid).toBe('124.00');

    await post('/commission-payouts', { staff_id: s.barber1, period_start: today, period_end: today, method: 'cash', idempotency_key: 'team-payout-0001' }).expect(201);
    const sum2 = (await get(`/commissions/summary?from=${today}&to=${today}`).expect(200)).body.data;
    expect(row(s.barber1, sum2).totals).toMatchObject({ paid_out: '92.00', unpaid: '0.00' });
    expect(sum2.totals.unpaid).toBe('32.00');

    // barbers see their own ledger, never the salon summary or other payouts
    await asBarber(t.http().get(`/api/v1/commissions/summary?from=${today}&to=${today}`)).expect(403);
    const own = (await asBarber(t.http().get(`/api/v1/commission-payouts?staff_id=${s.barber1}`)).expect(200)).body.data;
    expect(own).toHaveLength(1);
    await asBarber(t.http().get(`/api/v1/commission-payouts?staff_id=${s.barber2}`)).expect(403);
  });

  it("moves a barber's login with them on transfer", async () => {
    await post('/platform/subscriptions', { plan_code: 'pro' }).expect(201);
    const b2 = (await post('/branches', { name: 'Zamalek', working_hours: Array.from({ length: 7 }, (_, d) => ({ day_of_week: d, start_minute: 600, end_minute: 1320 })) }).expect(201)).body.data.id;
    // clear the upcoming appointments, which would block the moves
    const day = futureDate(4);
    const appts = (await get(`/appointments?from=${encodeURIComponent(at(day, '00:00'))}&to=${encodeURIComponent(at(day, '23:59'))}`).expect(200)).body.data;
    for (const a of appts) await post(`/appointments/${a.id}/cancel`, { reason: 'move' }).expect(200);
    await post(`/staff/${s.barber1}/transfer`, { branch_id: b2 }).expect(201);
    const me = (await asBarber(t.http().get('/api/v1/salons/current')).expect(200)).body.data;
    expect(me.my_branch_id).toBe(b2);
    // the owner's salon-wide membership is untouched by moving the barber they are linked to
    await post(`/staff/${s.barber2}/transfer`, { branch_id: b2 }).expect(201);
    expect((await get('/salons/current').expect(200)).body.data.my_branch_id).toBeNull();
  });

  it('unlinking or terminating removes a barber’s access, keeping their earnings', async () => {
    await s.auth(t.http().delete(`/api/v1/staff/${s.barber1}/account`)).expect(200);
    await asBarber(t.http().get('/api/v1/salons/current')).expect(403);
    expect((await get(`/staff/${s.barber1}/account`).expect(200)).body.data).toBeNull();
    const ledger = (await get(`/staff/${s.barber1}/commissions?from=${today}&to=${today}`).expect(200)).body.data;
    expect(ledger.totals.net).toBe('92.00');

    // re-link the same phone (membership reactivated, password unchanged), then terminate
    const again = (await post(`/staff/${s.barber1}/account`, { phone: barberPhone }).expect(201)).body.data;
    expect(again.temporary_password).toBeUndefined();
    const login = (await t.http().post('/api/v1/auth/login').send({ phone: barberPhone, password: 'Barber-own-pass1' }).expect(200)).body.data;
    barberToken = login.tokens.access_token;
    await asBarber(t.http().get('/api/v1/salons/current')).expect(200);
    await s.auth(t.http().patch(`/api/v1/staff/${s.barber1}`)).send({ status: 'terminated' }).expect(200);
    await asBarber(t.http().get('/api/v1/salons/current')).expect(403);
  });

  it('tenant isolation: salon B cannot link, read or summarise salon A barbers', async () => {
    const B = await registerSalon(t, 'Team Intruder');
    expect((await B.auth(t.http().post(`/api/v1/staff/${s.barber2}/account`)).send({ phone: nextPhone() })).status).toBe(404);
    expect((await B.auth(t.http().get(`/api/v1/staff/${s.barber2}/account`))).status).toBe(404);
    const sum = (await B.auth(t.http().get(`/api/v1/commissions/summary?from=${today}&to=${today}`)).expect(200)).body.data;
    expect(sum.staff).toHaveLength(0);
    expect(sum.totals.net).toBe('0.00');
    expect((await B.auth(t.http().post('/api/v1/commission-payouts')).send({ staff_id: s.barber2, period_start: today, period_end: today })).status).toBe(404);
  });

  it('a receptionist cannot create barber logins', async () => {
    const phone = nextPhone();
    await post('/salons/current/members', { phone, full_name: 'Reception', role: 'RECEPTIONIST', temporary_password: 'Recep-pass-1' }).expect(201);
    const login = (await t.http().post('/api/v1/auth/login').send({ phone, password: 'Recep-pass-1' }).expect(200)).body.data;
    const rec = bearer(login.tokens.access_token, s.salonId);
    expect((await rec(t.http().post(`/api/v1/staff/${s.barber2}/account`)).send({ phone: nextPhone() })).status).toBe(403);
    expect((await rec(t.http().get(`/api/v1/commissions/summary?from=${today}&to=${today}`))).status).toBe(403);
  });
});
