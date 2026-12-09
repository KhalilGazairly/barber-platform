import { PrismaClient } from '@prisma/client';
import { RegisteredSalon, TestCtx, bearer, createSuperAdmin, createTestApp, nextPhone, registerSalon } from './helpers';

/** Runs fn as the application DB role with a given tenant context. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function asTenant(prisma: PrismaClient, salonId: string | null, fn: (tx: any) => Promise<any>): Promise<any> {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.salon_id', ${salonId ?? ''}, true)`;
    return fn(tx);
  });
}

describe('Multi-tenancy & SaaS (integration)', () => {
  let t: TestCtx;
  let A: RegisteredSalon;
  let B: RegisteredSalon;

  beforeAll(async () => {
    t = await createTestApp();
    A = await registerSalon(t, 'Salon A');
    B = await registerSalon(t, 'Salon B');
  });
  afterAll(async () => { await t.prisma.$disconnect(); await t.app.close(); });

  describe('registration', () => {
    it('creates owner, salon, branch, settings, trial and OWNER role atomically', async () => {
      const salon = await A.auth(t.http().get('/api/v1/salons/current')).expect(200);
      expect(salon.body.data).toMatchObject({ id: A.salonId, status: 'active', currency: 'EGP', timezone: 'Africa/Cairo', my_role: 'OWNER' });
      const settings = await A.auth(t.http().get('/api/v1/salons/current/settings')).expect(200);
      expect(settings.body.data.booking_slot_interval_minutes).toBe(15);
      const sub = await A.auth(t.http().get('/api/v1/platform/subscriptions/current')).expect(200);
      expect(sub.body.data.status).toBe('trial');
      expect(new Date(sub.body.data.trial_ends_at).getTime()).toBeGreaterThan(Date.now() + 13 * 86_400_000);
      const branches = await A.auth(t.http().get('/api/v1/branches')).expect(200);
      expect(branches.body.data).toHaveLength(1);
      expect(branches.body.data[0].working_hours).toHaveLength(7);
    });

    it('refuses a second registration with the same phone', async () => {
      const before = t.sms.sentMessages().length;
      const other = await registerSalon(t, 'Other');
      await t.prisma.otp_verifications.updateMany({ where: { phone_normalized: other.phone }, data: { created_at: new Date(Date.now() - 120_000) } });
      await t.http().post('/api/v1/auth/send-otp').send({ phone: other.phone, purpose: 'register' }).expect(200);
      // no SMS is delivered for an already registered phone (anti-enumeration)
      expect(t.sms.sentMessages().slice(before).filter((m) => m.to === other.phone)).toHaveLength(1);
      const res = await t.http().post('/api/v1/auth/register').send({
        full_name: 'Dup', phone: A.phone, password: 'Str0ng-pass!', phone_verification_token: 'y'.repeat(40),
        salon: { name: 'Dup' }, branch: { name: 'Dup' },
      });
      expect(res.status).toBe(409);
    });

    it('lets an existing user open an additional salon', async () => {
      const res = await t.http().post('/api/v1/salons').set('Authorization', `Bearer ${A.token}`)
        .send({ salon: { name: 'A Second' }, branch: { name: 'Downtown' } }).expect(201);
      const me = await t.http().get('/api/v1/auth/me').set('Authorization', `Bearer ${A.token}`).expect(200);
      expect(me.body.data.salons.map((s: { salon_id: string }) => s.salon_id)).toEqual(expect.arrayContaining([A.salonId, res.body.data.salon.id]));
    });
  });

  describe('Salon A cannot access Salon B', () => {
    it('rejects X-Salon-Id of a salon the user is not a member of', async () => {
      const res = await t.http().get('/api/v1/salons/current').set('Authorization', `Bearer ${A.token}`).set('X-Salon-Id', B.salonId);
      expect(res.status).toBe(403);
      const branches = await t.http().get('/api/v1/branches').set('Authorization', `Bearer ${A.token}`).set('X-Salon-Id', B.salonId);
      expect(branches.status).toBe(403);
    });

    it('returns 404 for B resources by id inside A context (IDOR)', async () => {
      await A.auth(t.http().get(`/api/v1/branches/${B.branchId}`)).expect(404);
      const patch = await A.auth(t.http().patch(`/api/v1/branches/${B.branchId}`)).send({ name: 'hijack' });
      expect(patch.status).toBe(404);
      const b = await B.auth(t.http().get(`/api/v1/branches/${B.branchId}`)).expect(200);
      expect(b.body.data.name).toBe('Main Branch');
    });

    it('requires X-Salon-Id for business endpoints', async () => {
      const res = await t.http().get('/api/v1/branches').set('Authorization', `Bearer ${A.token}`);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('SALON_CONTEXT_REQUIRED');
    });
  });

  describe('PostgreSQL RLS (application role, no BYPASSRLS)', () => {
    it('the application role cannot bypass RLS', async () => {
      const rows = await t.prisma.$queryRaw<{ rolbypassrls: boolean; rolsuper: boolean }[]>`SELECT rolbypassrls, rolsuper FROM pg_roles WHERE rolname = current_user`;
      expect(rows[0]).toEqual({ rolbypassrls: false, rolsuper: false });
    });

    it('without tenant context no tenant rows are visible', async () => {
      const n = await asTenant(t.prisma, null, (tx) => tx.branches.count());
      expect(n).toBe(0);
      const s = await asTenant(t.prisma, null, (tx) => tx.salons.count());
      expect(s).toBe(0);
    });

    it('tenant context A sees only A rows, even without WHERE clauses', async () => {
      const branches = await asTenant(t.prisma, A.salonId, (tx) => tx.branches.findMany());
      expect(branches.length).toBeGreaterThan(0);
      expect(branches.every((b: { salon_id: string }) => b.salon_id === A.salonId)).toBe(true);
      const audit = await asTenant(t.prisma, A.salonId, (tx) => tx.audit_logs.findMany());
      expect(audit.every((r: { salon_id: string }) => r.salon_id === A.salonId)).toBe(true);
    });

    it('cannot insert rows for another salon', async () => {
      await expect(asTenant(t.prisma, A.salonId, (tx) => tx.branches.create({ data: { salon_id: B.salonId, name: 'evil' } })))
        .rejects.toThrow(/row-level security/);
    });

    it('cannot update rows of another salon', async () => {
      const n = await asTenant(t.prisma, A.salonId, (tx) => tx.branches.updateMany({ where: { id: B.branchId }, data: { name: 'evil' } }));
      expect(n.count).toBe(0);
    });

    it('composite foreign keys block cross-tenant references', async () => {
      // a staff row in A pointing at B's branch fails even if salon_id is A's
      await expect(asTenant(t.prisma, A.salonId, (tx) => tx.staff.create({ data: { salon_id: A.salonId, branch_id: B.branchId, display_name: 'x' } })))
        .rejects.toThrow();
    });

    it('financial tables cannot be deleted by the application role', async () => {
      await expect(asTenant(t.prisma, A.salonId, (tx) => tx.$executeRawUnsafe('DELETE FROM payments'))).rejects.toThrow(/permission denied/);
      await expect(asTenant(t.prisma, A.salonId, (tx) => tx.$executeRawUnsafe('DELETE FROM invoices'))).rejects.toThrow(/permission denied/);
      await expect(asTenant(t.prisma, A.salonId, (tx) => tx.$executeRawUnsafe('UPDATE audit_logs SET action = action'))).rejects.toThrow(/permission denied/);
    });
  });

  describe('branches, permissions and plan limits', () => {
    it('enforces the plan branch limit (starter: 1 branch)', async () => {
      const res = await A.auth(t.http().post('/api/v1/branches')).send({ name: 'Second Branch' });
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('PLAN_LIMIT_REACHED');
    });

    it('allows more branches after upgrading the plan', async () => {
      await A.auth(t.http().post('/api/v1/platform/subscriptions')).send({ plan_code: 'pro' }).expect(201);
      const res = await A.auth(t.http().post('/api/v1/branches')).send({
        name: 'Nasr City', city: 'Cairo',
        working_hours: [{ day_of_week: 5, start_minute: 14 * 60, end_minute: 26 * 60 }],
      }).expect(201);
      expect(res.body.data.working_hours).toEqual([{ day_of_week: 5, start_minute: 840, end_minute: 1560 }]);
    });

    it('rejects overlapping working periods', async () => {
      const res = await A.auth(t.http().patch(`/api/v1/branches/${A.branchId}`)).send({
        working_hours: [
          { day_of_week: 1, start_minute: 600, end_minute: 900 },
          { day_of_week: 1, start_minute: 800, end_minute: 1000 },
        ],
      });
      expect(res.status).toBe(400);
    });

    it('enforces role permissions (barber cannot manage branches)', async () => {
      const phone = nextPhone();
      const invite = await A.auth(t.http().post('/api/v1/salons/current/members')).send({ phone, full_name: 'Barber One', role: 'BARBER', temporary_password: 'Temp-pass-1' }).expect(201);
      expect(invite.body.data.temporary_password).toBe('Temp-pass-1');
      const login = await t.http().post('/api/v1/auth/login').send({ phone, password: 'Temp-pass-1' }).expect(200);
      const auth = bearer(login.body.data.tokens.access_token, A.salonId);
      await auth(t.http().get('/api/v1/branches')).expect(200);
      await auth(t.http().post('/api/v1/branches')).send({ name: 'Nope' }).expect(403);
      await auth(t.http().patch('/api/v1/salons/current/settings')).send({ tax_enabled: true }).expect(403);
      // the barber still has no access to salon B
      await bearer(login.body.data.tokens.access_token, B.salonId)(t.http().get('/api/v1/branches')).expect(403);
    });

    it('owner can update settings, with validation', async () => {
      await A.auth(t.http().patch('/api/v1/salons/current/settings')).send({ booking_slot_interval_minutes: 7 }).expect(400);
      const ok = await A.auth(t.http().patch('/api/v1/salons/current/settings')).send({ booking_slot_interval_minutes: 30, tax_enabled: true }).expect(200);
      expect(ok.body.data.booking_slot_interval_minutes).toBe(30);
    });
  });

  describe('subscriptions', () => {
    it('expires trials automatically and blocks write paths, but keeps read access', async () => {
      const C = await registerSalon(t, 'Salon C');
      await asTenant(t.prisma, C.salonId, (tx) => tx.salon_subscriptions.updateMany({
        where: { salon_id: C.salonId }, data: { trial_ends_at: new Date(Date.now() - 1000), current_period_end: new Date(Date.now() - 500), current_period_start: new Date(Date.now() - 86_400_000) },
      }));
      const rows = await t.prisma.$queryRaw<{ n: number }[]>`SELECT job_expire_subscriptions(now()) AS n`;
      expect(Number(rows[0].n)).toBeGreaterThanOrEqual(1);
      const sub = await C.auth(t.http().get('/api/v1/platform/subscriptions/current')).expect(200);
      expect(sub.body.data.status).toBe('expired');
      const blocked = await C.auth(t.http().post('/api/v1/branches')).send({ name: 'X' });
      expect(blocked.status).toBe(402);
      expect(blocked.body.error.code).toBe('SUBSCRIPTION_INACTIVE');
      await C.auth(t.http().get('/api/v1/branches')).expect(200);
      // salon status is independent from subscription status
      const salon = await C.auth(t.http().get('/api/v1/salons/current')).expect(200);
      expect(salon.body.data.status).toBe('active');
    });

    it('cancels a trial immediately', async () => {
      const D = await registerSalon(t, 'Salon D');
      const res = await D.auth(t.http().post('/api/v1/platform/subscriptions/cancel')).send({ at_period_end: true }).expect(200);
      expect(res.body.data.status).toBe('cancelled');
    });
  });

  describe('platform admin', () => {
    it('is isolated from salon users and can manage salons and payments', async () => {
      await t.http().get('/api/v1/platform/admin/overview').set('Authorization', `Bearer ${A.token}`).expect(403);
      const admin = await createSuperAdmin(t);
      const auth = bearer(admin.token);
      const overview = await auth(t.http().get('/api/v1/platform/admin/overview')).expect(200);
      expect(overview.body.data.salons.active).toBeGreaterThanOrEqual(2);
      const list = await auth(t.http().get('/api/v1/platform/admin/salons?search=Salon B')).expect(200);
      expect(list.body.meta.total).toBeGreaterThanOrEqual(1);

      const pay = await auth(t.http().post('/api/v1/platform/admin/payments')).send({ salon_id: B.salonId, amount: '299.00', method: 'bank_transfer', months: 1, reference: 'TRX-1' }).expect(201);
      expect(pay.body.data.subscription.status).toBe('active');
      const bSub = await B.auth(t.http().get('/api/v1/platform/subscriptions/current')).expect(200);
      expect(bSub.body.data.status).toBe('active');
      const bPayments = await B.auth(t.http().get('/api/v1/platform/payments')).expect(200);
      expect(bPayments.body.data).toHaveLength(1);

      // admin cannot reach salon business data through the business API
      const biz = await t.http().get('/api/v1/branches').set('Authorization', `Bearer ${admin.token}`).set('X-Salon-Id', B.salonId);
      expect(biz.status).toBe(403);

      await auth(t.http().patch(`/api/v1/platform/admin/salons/${B.salonId}/status`)).send({ status: 'suspended', reason: 'test' }).expect(200);
      const suspended = await B.auth(t.http().get('/api/v1/branches'));
      expect(suspended.status).toBe(403);
      expect(suspended.body.error.code).toBe('SALON_INACTIVE');
      await auth(t.http().patch(`/api/v1/platform/admin/salons/${B.salonId}/status`)).send({ status: 'active' }).expect(200);
      await B.auth(t.http().get('/api/v1/branches')).expect(200);
      const logs = await auth(t.http().get('/api/v1/platform/admin/audit-logs')).expect(200);
      expect(logs.body.data.length).toBeGreaterThan(0);
    });
  });
});
