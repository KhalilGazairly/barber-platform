import { AddressInfo } from 'net';
import { ApiError, MemoryTokenStore, createBusinessClient, createCustomerClient } from '@barber/api-client';
import { TestCtx, createTestApp, lastOtp, nextPhone } from './helpers';
import { Shop, TZ, at, futureDate, openAllDay, setupShop } from './fixtures';
import { localDate } from '../src/common/utils/time';

/** Contract test: the shared client used by the apps works against the real API. */
describe('@barber/api-client against the API', () => {
  let t: TestCtx;
  let s: Shop;
  let base: string;

  beforeAll(async () => {
    t = await createTestApp();
    await t.app.listen(0);
    base = `http://127.0.0.1:${(t.app.getHttpServer().address() as AddressInfo).port}/api/v1`;
    s = await setupShop(t, 'Client Shop');
    await openAllDay(t, s);
  });
  afterAll(async () => { await t.prisma.$disconnect(); await t.app.close(); });

  it('business flow: login, dashboard, book, check out, pay', async () => {
    const api = createBusinessClient({ baseUrl: base, salonId: () => s.salonId });
    const { salons } = await api.auth.login({ phone: s.phone, password: s.password });
    expect(salons[0].salon_id).toBe(s.salonId);
    const [branch] = await api.branches.list();
    const day = futureDate(2);
    const { slots } = await api.appointments.availability({ branch_id: branch.id, date: day, service_ids: [s.haircut] });
    expect(slots.length).toBeGreaterThan(0);
    const appt = await api.appointments.create({ branch_id: branch.id, customer_id: s.customer, staff_id: s.barber1, service_ids: [s.haircut], starts_at: at(day, '12:00') });
    for (const a of ['check-in', 'start', 'complete'] as const) await api.appointments.action(appt.id, a);
    const inv = await api.appointments.checkout(appt.id);
    await api.pos.issue(inv.id);
    const paid = await api.pos.pay(inv.id, { method: 'card', amount: inv.total });
    expect(paid.invoice.status).toBe('paid');
    const dash = await api.reports.dashboard();
    expect(dash.date).toBe(localDate(new Date(), TZ));
    const page = await api.customers.list({ search: 'Karim' });
    expect(page.items.length).toBeGreaterThan(0);
    const booking = { branch_id: branch.id, customer_id: s.customer, staff_id: s.barber1, service_ids: [s.haircut], starts_at: at(day, '15:00') };
    await api.appointments.create(booking);
    const err = await api.appointments.create(booking).catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.code).toBe('SLOT_UNAVAILABLE');
  });

  it('refreshes an expired access token transparently', async () => {
    const tokens = new MemoryTokenStore();
    const api = createBusinessClient({ baseUrl: base, salonId: () => s.salonId, tokens });
    await api.auth.login({ phone: s.phone, password: s.password });
    const good = tokens.get()!;
    tokens.set({ ...good, access_token: 'expired.token.value' });
    await expect(api.branches.list()).resolves.toHaveLength(1);
    expect(tokens.get()!.refresh_token).not.toBe(good.refresh_token);
  });

  it('customer flow: OTP login, book, queue, loyalty', async () => {
    const api = createCustomerClient({ baseUrl: base, salonId: () => s.salonId });
    const salons = await api.discovery.salons({ search: 'Client Shop' });
    expect(salons.map((x) => x.id)).toContain(s.salonId);
    const phone = nextPhone();
    await api.auth.sendOtp(phone);
    const r = await api.auth.verifyOtp(phone, lastOtp(t, phone), 'Client Customer');
    expect(r.is_new).toBe(true);
    const appt = await api.booking.book({ branch_id: s.branchId, service_ids: [s.beard], starts_at: at(futureDate(3), '13:00') });
    expect((await api.booking.list()).map((a) => a.id)).toContain(appt.id);
    await api.booking.cancel(appt.id);
    const entry = await api.queue.join({ branch_id: s.branchId, service_ids: [s.beard] });
    expect(entry.ticket_number).toBeGreaterThan(0);
    expect((await api.queue.active())[0].id).toBe(entry.id);
    const rewards = await api.loyalty.rewards();
    expect(rewards.balance).toBe(0);
  });
});
