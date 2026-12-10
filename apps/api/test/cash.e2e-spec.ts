import { TestCtx, bearer, createTestApp, nextPhone, registerSalon } from './helpers';
import { Shop, TZ, setupShop } from './fixtures';
import { addDays, localDate } from '../src/common/utils/time';

/** Day close: expected cash, counted cash, float carried to the next day, void and re-close. */
describe('Day close / cash drawer (integration)', () => {
  let t: TestCtx;
  let s: Shop;
  const today = localDate(new Date(), TZ);
  const yesterday = addDays(today, -1);
  const post = (path: string, body: Record<string, unknown> = {}) => s.auth(t.http().post(`/api/v1${path}`)).send(body);
  const get = (path: string) => s.auth(t.http().get(`/api/v1${path}`));
  let receptionist: (r: import('supertest').Test) => import('supertest').Test;
  let haircutInvoice = '';

  const sale = async (staff_id: string, service_id: string, method: string) => {
    const inv = (await post('/invoices', { branch_id: s.branchId, items: [{ item_type: 'service', service_id, staff_id }] }).expect(201)).body.data;
    await post(`/invoices/${inv.id}/issue`).expect(200);
    await post(`/invoices/${inv.id}/payments`, { method, amount: inv.total }).expect(201);
    return inv.id as string;
  };

  beforeAll(async () => {
    t = await createTestApp();
    s = await setupShop(t, 'Cash Shop');
    await post('/commission-rules', { calculation_type: 'percentage', value: '40', effective_from: addDays(today, -10) }).expect(201);
    const phone = nextPhone();
    await post('/salons/current/members', { phone, full_name: 'Reception', role: 'RECEPTIONIST', temporary_password: 'Recep-pass-1' }).expect(201);
    const login = (await t.http().post('/api/v1/auth/login').send({ phone, password: 'Recep-pass-1' }).expect(200)).body.data;
    receptionist = bearer(login.tokens.access_token, s.salonId);
  });
  afterAll(async () => { await t.prisma.$disconnect(); await t.app.close(); });

  it('shows an empty day with a zero float', async () => {
    const p = (await get(`/cash-closings/preview?date=${yesterday}`).expect(200)).body.data;
    expect(p).toMatchObject({ branch_id: s.branchId, business_date: yesterday, opening_float: '0.00', expected_cash: '0.00', closing: null });
  });

  it('closes a day with a starting float that carries to the next day', async () => {
    const c = (await post('/cash-closings', { business_date: yesterday, opening_float: '100', counted_cash: '100', float_kept: '100' }).expect(201)).body.data;
    expect(c).toMatchObject({ business_date: yesterday, opening_float: '100', expected_cash: '100', difference: '0', deposited: '0' });
    const p = (await get(`/cash-closings/preview?date=${today}`).expect(200)).body.data;
    expect(p.opening_float).toBe('100.00');
    // a float typed by hand on the first closing is not reported as a later change
    const y = (await get(`/cash-closings/preview?date=${yesterday}`).expect(200)).body.data;
    expect(y).toMatchObject({ opening_float: '100.00', expected_cash: '100.00', changed_since_close: false });
  });

  it('expects float + cash in − cash refunds − cash expenses − cash commission payouts', async () => {
    haircutInvoice = await sale(s.barber1, s.haircut, 'cash'); // 150 cash, barber1 commission 60
    await sale(s.barber2, s.beard, 'card'); // 80 card
    await post('/commission-payouts', { staff_id: s.barber1, period_start: today, period_end: today, method: 'cash' }).expect(201); // 60 cash
    await post(`/invoices/${haircutInvoice}/refunds`, { amount: '50', method: 'cash', reason: 'Unhappy' }).expect(201);
    await post('/expenses', { branch_id: s.branchId, category: 'supplies', amount: '20', expense_date: today, payment_method: 'cash' }).expect(201);
    await post('/expenses', { branch_id: s.branchId, category: 'utilities', amount: '300', expense_date: today, payment_method: 'bank_transfer' }).expect(201);

    const p = (await get(`/cash-closings/preview?date=${today}`).expect(200)).body.data;
    expect(p).toMatchObject({
      opening_float: '100.00', cash_in: '150.00', cash_refunds: '50.00', cash_expenses: '20.00', cash_payouts: '60.00', expected_cash: '120.00',
      collected: { cash: '150.00', card: '80.00' }, refunds: { cash: '50.00' }, sales: { invoices: 2, total: '230.00' },
      open_invoices: { count: 0, balance_due: '0.00' },
    });
  });

  it('records counted cash, the difference and what was taken out; replays are idempotent; a second close is refused', async () => {
    const body = { business_date: today, counted_cash: '115', float_kept: '50', notes: 'short 5', idempotency_key: 'close-key-0001' };
    const c = (await receptionist(t.http().post('/api/v1/cash-closings')).send(body).expect(201)).body.data;
    expect(c).toMatchObject({ expected_cash: '120', counted_cash: '115', difference: '-5', float_kept: '50', deposited: '65', closed_by_name: 'Reception' });
    expect(c.summary.collected).toEqual({ cash: '150.00', card: '80.00' });
    const replay = (await receptionist(t.http().post('/api/v1/cash-closings')).send(body).expect(201)).body.data;
    expect(replay.id).toBe(c.id);
    expect((await receptionist(t.http().post('/api/v1/cash-closings')).send({ ...body, counted_cash: '116' })).status).toBe(409);
    const again = await post('/cash-closings', { business_date: today, counted_cash: '120' });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('DAY_ALREADY_CLOSED');
    expect((await post('/cash-closings', { business_date: addDays(today, 1), counted_cash: '0' })).status).toBe(422);
    expect((await post('/cash-closings', { business_date: today, counted_cash: '10', float_kept: '20' })).status).toBe(400);
  });

  it('flags a closed day that changed afterwards', async () => {
    await sale(s.barber2, s.beard, 'cash');
    const p = (await get(`/cash-closings/preview?date=${today}`).expect(200)).body.data;
    expect(p.closing.expected_cash).toBe('120');
    expect(p.expected_cash).toBe('200.00');
    expect(p.changed_since_close).toBe(true);
  });

  it('only owners/managers void a closing; the day can then be closed again', async () => {
    const live = (await get(`/cash-closings/preview?date=${today}`).expect(200)).body.data.closing;
    expect((await receptionist(t.http().post(`/api/v1/cash-closings/${live.id}/void`)).send({ reason: 'recount' })).status).toBe(403);
    expect((await post(`/cash-closings/${live.id}/void`, {})).status).toBe(400);
    await post(`/cash-closings/${live.id}/void`, { reason: 'late cash sale' }).expect(200);
    expect((await post(`/cash-closings/${live.id}/void`, { reason: 'again' })).status).toBe(422);
    const c = (await post('/cash-closings', { business_date: today, counted_cash: '200', float_kept: '50' }).expect(201)).body.data;
    expect(c).toMatchObject({ expected_cash: '200', difference: '0', deposited: '150' });
    const list = (await get('/cash-closings').expect(200)).body.data;
    expect(list.map((x: { business_date: string; voided_at: string | null }) => [x.business_date, !!x.voided_at])).toEqual([[today, false], [today, true], [yesterday, false]]);
    // the voided closing is kept with its reason (financial record)
    expect(list[1].void_reason).toBe('late cash sale');
  });

  it('keeps salons apart', async () => {
    const B = await registerSalon(t, 'Other Salon');
    const g = (path: string) => B.auth(t.http().get(`/api/v1${path}`));
    expect((await g(`/cash-closings/preview?branch_id=${s.branchId}`)).status).toBe(404);
    const own = (await g('/cash-closings/preview').expect(200)).body.data;
    expect(own).toMatchObject({ branch_id: B.branchId, cash_in: '0.00', expected_cash: '0.00' });
    expect((await g('/cash-closings').expect(200)).body.data).toEqual([]);
    const list = (await get('/cash-closings').expect(200)).body.data;
    expect((await B.auth(t.http().post(`/api/v1/cash-closings/${list[0].id}/void`)).send({ reason: 'nope' })).status).toBe(404);
  });
});
