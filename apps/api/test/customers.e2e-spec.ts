import { TestCtx, createTestApp, lastOtp, nextPhone } from './helpers';
import { Shop, customerLogin, setupShop } from './fixtures';

describe('Customers & CRM (integration)', () => {
  let t: TestCtx;
  let A: Shop;
  let B: Shop;
  beforeAll(async () => { t = await createTestApp(); A = await setupShop(t, 'CRM A'); B = await setupShop(t, 'CRM B'); });
  afterAll(async () => { await t.prisma.$disconnect(); await t.app.close(); });

  it('customers are local: the same phone exists independently in two salons', async () => {
    const phone = nextPhone();
    const a = await A.auth(t.http().post('/api/v1/customers')).send({ full_name: 'Omar A', phone, birth_date: '1995-04-10', favorite_haircut: 'Fade' }).expect(201);
    const dup = await A.auth(t.http().post('/api/v1/customers')).send({ full_name: 'Omar dup', phone });
    expect(dup.status).toBe(409);
    const b = await B.auth(t.http().post('/api/v1/customers')).send({ full_name: 'Omar B', phone }).expect(201);
    expect(a.body.data.id).not.toBe(b.body.data.id);

    await A.auth(t.http().post(`/api/v1/customers/${a.body.data.id}/notes`)).send({ body: 'Prefers short sides' }).expect(201);
    const inA = await A.auth(t.http().get(`/api/v1/customers/${a.body.data.id}`)).expect(200);
    expect(inA.body.data.notes).toHaveLength(1);
    expect(inA.body.data.preferences.favorite_haircut).toBe('Fade');
    const inB = await B.auth(t.http().get(`/api/v1/customers/${b.body.data.id}`)).expect(200);
    expect(inB.body.data.notes).toHaveLength(0);
    expect(inB.body.data.full_name).toBe('Omar B');
    // IDOR: salon A cannot open salon B's customer
    await A.auth(t.http().get(`/api/v1/customers/${b.body.data.id}`)).expect(404);
    await A.auth(t.http().patch(`/api/v1/customers/${b.body.data.id}`)).send({ full_name: 'hijack' }).expect(404);
    await A.auth(t.http().post(`/api/v1/customers/${b.body.data.id}/notes`)).send({ body: 'x' }).expect(404);
  });

  it('searches by name and phone with pagination', async () => {
    const res = await A.auth(t.http().get('/api/v1/customers?search=Omar&page_size=5')).expect(200);
    expect(res.body.meta).toMatchObject({ page: 1, page_size: 5 });
    expect(res.body.data.every((c: { full_name: string }) => /Omar/.test(c.full_name))).toBe(true);
  });

  it('keeps marketing consent independent from operational notification preferences', async () => {
    const c = (await A.auth(t.http().post('/api/v1/customers')).send({ full_name: 'Consent', phone: nextPhone(), marketing_consent: true }).expect(201)).body.data;
    await A.auth(t.http().patch(`/api/v1/customers/${c.id}`)).send({ operational_push_enabled: false }).expect(200);
    const got = await A.auth(t.http().get(`/api/v1/customers/${c.id}`)).expect(200);
    expect(got.body.data.consents).toMatchObject({ marketing_push: true, marketing_sms: true });
    expect(got.body.data.preferences.operational_push_enabled).toBe(false);
    const revoked = await A.auth(t.http().put(`/api/v1/customers/${c.id}/consents`)).send({ marketing_push: false }).expect(200);
    expect(revoked.body.data).toMatchObject({ marketing_push: false, marketing_sms: true });
    // consent history is an append-only ledger
    const rows = await t.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.salon_id', ${A.salonId}, true)`;
      return tx.customer_consents.findMany({ where: { customer_id: c.id } });
    });
    expect(rows).toHaveLength(3);
  });

  it('customer app: new customers must give a name; profile is per salon', async () => {
    const phone = nextPhone();
    await t.http().post('/api/v1/customer/auth/send-otp').send({ salon_id: A.salonId, phone }).expect(200);
    const noName = await t.http().post('/api/v1/customer/auth/verify-otp').send({ salon_id: A.salonId, phone, code: lastOtp(t, phone) });
    expect(noName.status).toBe(422);
    expect(noName.body.error.code).toBe('NAME_REQUIRED');
    // a wrong code never reveals whether the phone is a customer
    const wrong = await t.http().post('/api/v1/customer/auth/verify-otp').send({ salon_id: A.salonId, phone, code: lastOtp(t, phone) === '000000' ? '111111' : '000000' });
    expect(wrong.body.error.code).toBe('OTP_INVALID');
    // the same code still works once the name is supplied, and is then consumed
    const named = await t.http().post('/api/v1/customer/auth/verify-otp').send({ salon_id: A.salonId, phone, code: lastOtp(t, phone), full_name: 'Nour' }).expect(200);
    expect(named.body.data).toMatchObject({ is_new: true, customer: { full_name: 'Nour' } });
    const replay = await t.http().post('/api/v1/customer/auth/verify-otp').send({ salon_id: A.salonId, phone, code: lastOtp(t, phone), full_name: 'Nour' });
    expect(replay.status).toBe(422);

    const c = await customerLogin(t, A.salonId);
    const me = await c.auth(t.http().get('/api/v1/customer/me')).expect(200);
    expect(me.body.data.salon_id).toBe(A.salonId);
    const upd = await c.auth(t.http().patch('/api/v1/customer/me')).send({ favorite_haircut: 'Buzz', preferred_staff_id: A.barber1 }).expect(200);
    expect(upd.body.data.preferences.favorite_haircut).toBe('Buzz');
    // preferred barber from another salon is rejected
    const bad = await c.auth(t.http().patch('/api/v1/customer/me')).send({ preferred_staff_id: B.barber1 });
    expect(bad.status).toBe(422);
    await c.auth(t.http().post('/api/v1/customer/devices')).send({ fcm_token: 'x'.repeat(40), platform: 'android' }).expect(201);
  });

  it('customer refresh tokens rotate and are salon-bound', async () => {
    const c = await customerLogin(t, A.salonId);
    const wrongSalon = await t.http().post('/api/v1/customer/auth/refresh').send({ salon_id: B.salonId, refresh_token: c.refresh });
    expect(wrongSalon.status).toBe(401);
    const r = await t.http().post('/api/v1/customer/auth/refresh').send({ salon_id: A.salonId, refresh_token: c.refresh }).expect(200);
    expect(r.body.data.refresh_token).not.toBe(c.refresh);
    const reuse = await t.http().post('/api/v1/customer/auth/refresh').send({ salon_id: A.salonId, refresh_token: c.refresh });
    expect(reuse.body.error.code).toBe('TOKEN_REUSED');
    await c.auth(t.http().post('/api/v1/customer/auth/logout')).expect(401); // family revoked by reuse
  });

  it('public directory lists active salons only', async () => {
    const res = await t.http().get('/api/v1/public/salons?search=CRM').expect(200);
    const ids = res.body.data.map((s: { id: string }) => s.id);
    expect(ids).toEqual(expect.arrayContaining([A.salonId, B.salonId]));
    const profile = await t.http().get(`/api/v1/public/salons/${A.salonId}`).expect(200);
    expect(profile.body.data.branches[0].working_hours).toHaveLength(7);
    expect(profile.body.data).not.toHaveProperty('owner_user_id');
    await t.http().get('/api/v1/public/salons/00000000-0000-0000-0000-000000000000').expect(404);
  });
});
