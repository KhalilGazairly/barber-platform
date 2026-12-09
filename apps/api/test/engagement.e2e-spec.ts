import { TestCtx, asSalon, createTestApp, nextPhone, registerSalon } from './helpers';
import { Shop, TZ, at, customerLogin, futureDate, setupShop } from './fixtures';
import { addDays, localDate, zonedParts } from '../src/common/utils/time';
import { JobsService } from '../src/modules/jobs/jobs.service';
import { PushService } from '../src/modules/messaging/push.service';

describe('Notifications, jobs, campaigns, reviews & reports (integration)', () => {
  let t: TestCtx;
  let s: Shop;
  let jobs: JobsService;
  let push: PushService;
  const today = localDate(new Date(), TZ);
  const post = (path: string, body: Record<string, unknown> = {}) => s.auth(t.http().post(`/api/v1${path}`)).send(body);
  const get = (path: string) => s.auth(t.http().get(`/api/v1${path}`));
  const token = () => `fcm-test-token-${Math.random().toString(36).slice(2)}-${Date.now()}`;

  beforeAll(async () => {
    t = await createTestApp();
    jobs = t.app.get(JobsService);
    push = t.app.get(PushService);
    s = await setupShop(t, 'Engagement Shop');
  });
  afterAll(async () => { await t.prisma.$disconnect(); await t.app.close(); });

  describe('push dispatch', () => {
    it('delivers booking confirmations to registered devices, logs attempts and skips customers without devices', async () => {
      const me = await customerLogin(t, s.salonId);
      const tok = token();
      await me.auth(t.http().post('/api/v1/customer/devices')).send({ fcm_token: tok, platform: 'android' }).expect(201);
      const day = futureDate(4);
      const appt = (await me.auth(t.http().post('/api/v1/customer/appointments')).send({ branch_id: s.branchId, service_ids: [s.beard], starts_at: at(day, '12:00') }).expect(201)).body.data;
      // a booking for a customer without a device
      await post('/appointments', { branch_id: s.branchId, customer_id: s.customer, staff_id: s.barber2, service_ids: [s.beard], starts_at: at(day, '15:00') }).expect(201);

      await jobs.run('notifications.dispatch');
      const sent = push.sentMessages().filter((m) => m.token === tok);
      expect(sent).toHaveLength(1);
      expect(sent[0].data?.appointment_id ?? sent[0].data?.type).toBeTruthy();

      const rows: { status: string; type: string; customer_id: string; failure_reason: string | null }[] =
        await asSalon(t, s.salonId, (tx) => tx.notifications.findMany({ where: { salon_id: s.salonId, type: 'booking_confirmed' } }));
      expect(rows.find((r) => r.customer_id === me.customerId)?.status).toBe('sent');
      expect(rows.find((r) => r.customer_id === s.customer)).toMatchObject({ status: 'skipped', failure_reason: 'no_device' });
      const logs = await asSalon(t, s.salonId, (tx) => tx.notification_logs.count({ where: { salon_id: s.salonId } }));
      expect(logs).toBeGreaterThan(0);

      // running again sends nothing twice
      await jobs.run('notifications.dispatch');
      expect(push.sentMessages().filter((m) => m.token === tok)).toHaveLength(1);

      // the reminder is scheduled 2h before and only goes out once due
      const startsAt = new Date(appt.starts_at);
      await jobs.run('notifications.dispatch', new Date(startsAt.getTime() - 3 * 3_600_000));
      expect(push.sentMessages().filter((m) => m.token === tok)).toHaveLength(1);
      await jobs.run('notifications.dispatch', new Date(startsAt.getTime() - 3_600_000));
      const after = push.sentMessages().filter((m) => m.token === tok);
      expect(after).toHaveLength(2);
      expect(after[1].data?.type).toBe('booking_reminder');

      const inbox = (await me.auth(t.http().get('/api/v1/customer/notifications')).expect(200)).body.data;
      expect(inbox.length).toBeGreaterThanOrEqual(2);
    });
  });

  describe('campaigns', () => {
    it('only messages customers with marketing consent (BR-N-2)', async () => {
      const yes = await customerLogin(t, s.salonId);
      const no = await customerLogin(t, s.salonId);
      const yesTok = token();
      const noTok = token();
      await yes.auth(t.http().post('/api/v1/customer/devices')).send({ fcm_token: yesTok, platform: 'ios' }).expect(201);
      await no.auth(t.http().post('/api/v1/customer/devices')).send({ fcm_token: noTok, platform: 'ios' }).expect(201);
      await yes.auth(t.http().put('/api/v1/customer/me/consents')).send({ marketing_push: true }).expect(200);
      // granted then withdrawn: the latest consent wins
      await no.auth(t.http().put('/api/v1/customer/me/consents')).send({ marketing_push: true }).expect(200);
      await no.auth(t.http().put('/api/v1/customer/me/consents')).send({ marketing_push: false }).expect(200);

      const preview = (await post('/campaigns/preview', {}).expect(200)).body.data;
      expect(preview.matched).toBeGreaterThanOrEqual(3);
      expect(preview.with_consent).toBe(1);

      const c = (await post('/campaigns', { name: 'Eid offer', title: 'عيد سعيد', body: 'خصم ٢٠٪ طول الأسبوع' }).expect(201)).body.data;
      expect(c.status).toBe('draft');
      await post(`/campaigns/${c.id}/send`, {}).expect(200);
      await jobs.run('campaigns.dispatch');
      await jobs.run('notifications.dispatch');

      expect(push.sentMessages().filter((m) => m.token === yesTok && m.title === 'عيد سعيد')).toHaveLength(1);
      expect(push.sentMessages().filter((m) => m.token === noTok && m.title === 'عيد سعيد')).toHaveLength(0);
      const detail = (await get(`/campaigns/${c.id}`).expect(200)).body.data;
      expect(detail.status).toBe('sent');
      expect(detail.recipients_count).toBe(1);
      expect(detail.recipients.sent).toBe(1);
      expect(detail.recipients.skipped_no_consent).toBeGreaterThanOrEqual(2);
      expect((await post(`/campaigns/${c.id}/send`, {})).status).toBe(422);
    });
  });

  describe('scheduled jobs', () => {
    it('sends birthday greetings once per year to consenting customers only', async () => {
      const p = zonedParts(new Date(), TZ);
      const birth = `1990-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
      const fan = (await post('/customers', { full_name: 'Birthday Fan', phone: nextPhone(), birth_date: birth }).expect(201)).body.data.id;
      const quiet = (await post('/customers', { full_name: 'Birthday Quiet', phone: nextPhone(), birth_date: birth }).expect(201)).body.data.id;
      await s.auth(t.http().put(`/api/v1/customers/${fan}/consents`)).send({ marketing_push: true }).expect(200);
      await jobs.run('birthdays.send');
      await jobs.run('birthdays.send');
      const rows: { customer_id: string }[] = await asSalon(t, s.salonId, (tx) => tx.notifications.findMany({ where: { salon_id: s.salonId, type: 'birthday_offer' } }));
      expect(rows.map((r) => r.customer_id)).toEqual([fan]);
      expect(rows.some((r) => r.customer_id === quiet)).toBe(false);
    });

    it('warns before and then expires memberships', async () => {
      const plan = (await post('/memberships/plans', { name_ar: 'باقة قصيرة', price: '0', duration_days: 2, items: [{ service_id: s.beard, quantity: 1 }] }).expect(201)).body.data;
      const inv = (await post(`/customers/${s.customer}/memberships`, { plan_id: plan.id, branch_id: s.branchId }).expect(201)).body.data;
      expect(inv.status).toBe('paid'); // free plan is paid on issue
      await jobs.run('memberships.expire');
      let [m] = (await get(`/customers/${s.customer}/memberships`).expect(200)).body.data;
      expect(m.status).toBe('active');
      expect(m.expiry_notified_at).not.toBeNull();
      await jobs.run('memberships.expire', new Date(Date.now() + 3 * 86_400_000));
      [m] = (await get(`/customers/${s.customer}/memberships`).expect(200)).body.data;
      expect(m.status).toBe('expired');
    });

  });

  describe('reviews', () => {
    it('lets a customer review a completed appointment once; staff reply and moderate', async () => {
      const me = await customerLogin(t, s.salonId);
      const day = futureDate(5);
      const a = (await me.auth(t.http().post('/api/v1/customer/appointments')).send({ branch_id: s.branchId, staff_id: s.barber1, service_ids: [s.haircut], starts_at: at(day, '11:00') }).expect(201)).body.data;
      const early = await me.auth(t.http().post(`/api/v1/customer/appointments/${a.id}/review`)).send({ rating: 5 });
      expect(early.status).toBe(422);
      for (const step of ['check-in', 'start', 'complete']) await post(`/appointments/${a.id}/${step}`).expect(200);
      const r = (await me.auth(t.http().post(`/api/v1/customer/appointments/${a.id}/review`)).send({ rating: 4, comment: 'ممتاز' }).expect(201)).body.data;
      expect(r.staff_id).toBe(s.barber1);
      expect((await me.auth(t.http().post(`/api/v1/customer/appointments/${a.id}/review`)).send({ rating: 1 })).status).toBe(409);
      const other = await customerLogin(t, s.salonId);
      expect((await other.auth(t.http().post(`/api/v1/customer/appointments/${a.id}/review`)).send({ rating: 1 })).status).toBe(404);

      await post(`/reviews/${r.id}/reply`, { reply: 'شكراً لزيارتك' }).expect(200);
      const list = (await get(`/reviews?staff_id=${s.barber1}`).expect(200)).body;
      expect(list.meta.summary.average_rating).toBe(4);
      const pub = (await t.http().get(`/api/v1/public/salons/${s.salonId}/reviews`).expect(200)).body.data;
      expect(pub.count).toBe(1);
      expect(pub.reviews[0]).not.toHaveProperty('customer_id');
      expect(pub.reviews[0].reply).toBe('شكراً لزيارتك');
      await s.auth(t.http().patch(`/api/v1/reviews/${r.id}`)).send({ is_published: false }).expect(200);
      expect((await t.http().get(`/api/v1/public/salons/${s.salonId}/reviews`).expect(200)).body.data.count).toBe(0);
    });
  });

  describe('reports', () => {
    it('produces consistent sales, profit, staff and service figures', async () => {
      const R = await setupShop(t, 'Report Shop');
      const p = (path: string, body: Record<string, unknown> = {}) => R.auth(t.http().post(`/api/v1${path}`)).send(body);
      const g = (path: string) => R.auth(t.http().get(`/api/v1${path}`));
      await p('/commission-rules', { calculation_type: 'percentage', value: '10', effective_from: addDays(today, -1) }).expect(201);
      const a = (await p('/appointments', { branch_id: R.branchId, customer_id: R.customer, staff_id: R.barber1, service_ids: [R.haircut, R.beard], starts_at: at(futureDate(1), '10:00') }).expect(201)).body.data;
      for (const step of ['check-in', 'start', 'complete']) await p(`/appointments/${a.id}/${step}`).expect(200);
      const inv = (await p(`/appointments/${a.id}/checkout`).expect(201)).body.data;
      await p(`/invoices/${inv.id}/issue`).expect(200);
      await p(`/invoices/${inv.id}/payments`, { method: 'cash', amount: '200' }).expect(201);
      await p(`/invoices/${inv.id}/payments`, { method: 'card', amount: '30' }).expect(201);
      await p('/expenses', { branch_id: R.branchId, category: 'supplies', amount: '30', expense_date: today }).expect(201);

      const sales = (await g(`/reports/sales?from=${today}&to=${today}`).expect(200)).body.data;
      expect(sales.totals).toMatchObject({ invoices: 1, sales: '230.00', collected: '230.00', cash: '200.00', card: '30.00', expenses: '30.00', commissions: '23.00', net_profit: '177.00' });
      expect(sales.days).toHaveLength(1);

      const staff = (await g(`/reports/staff-performance?from=${today}&to=${today}`).expect(200)).body.data.staff;
      expect(staff.find((x: { staff_id: string }) => x.staff_id === R.barber1)).toMatchObject({ services: 2, revenue: '230.00', commission: '23.00' });

      const services = (await g(`/reports/services?from=${today}&to=${today}`).expect(200)).body.data.services;
      expect(services[0]).toMatchObject({ service_id: R.haircut, count: 1, revenue: '150.00' });

      const dash = (await g('/reports/dashboard').expect(200)).body.data;
      expect(dash.collected).toMatchObject({ total: '230.00', net: '230.00' });
      expect(dash.sales.invoices).toBe(1);

      const customers = (await g(`/reports/customers?from=${today}&to=${today}`).expect(200)).body.data;
      expect(customers.active_customers).toBe(1);
      expect(customers.top_customers[0]).toMatchObject({ customer_id: R.customer, spent: '230.00' });

      // reports never leak another salon's numbers
      const own = (await get(`/reports/sales?from=${today}&to=${today}`).expect(200)).body.data;
      expect(own.totals.cash).toBe('0.00');
      expect((await g(`/reports/sales?from=${today}&to=${addDays(today, 400)}`)).status).toBe(400);
    });
  });

  describe('subscription expiry', () => {
    // runs last: the job expires every trial in the test database
    it('expires trials through the subscription job', async () => {
      const other = await registerSalon(t, 'Trial Ends');
      const n = await jobs.run('subscriptions.expire', new Date(Date.now() + 15 * 86_400_000));
      expect(n).toBeGreaterThanOrEqual(1);
      const res = await other.auth(t.http().post('/api/v1/invoices')).send({ branch_id: other.branchId, items: [{ item_type: 'custom', description: 'x', unit_price: '10' }] });
      expect(res.status).toBe(402);
      expect(res.body.error.code).toBe('SUBSCRIPTION_INACTIVE');
      // reads keep working for an expired salon
      await other.auth(t.http().get('/api/v1/invoices')).expect(200);
    });
  });
});
