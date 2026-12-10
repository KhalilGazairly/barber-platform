import { TestCtx, bearer, createTestApp, nextPhone } from './helpers';
import { Shop, TZ, setupShop } from './fixtures';
import { addDays, localDate } from '../src/common/utils/time';

/** Expenses from the business app: retry-safe recording, who sees and voids what, tenant isolation. */
describe('Expenses (integration)', () => {
  let t: TestCtx;
  let a: Shop;
  let b: Shop;
  const today = localDate(new Date(), TZ);
  const yesterday = addDays(today, -1);
  const post = (s: Shop, path: string, body: Record<string, unknown> = {}) => s.auth(t.http().post(`/api/v1${path}`)).send(body);
  const get = (s: Shop, path: string) => s.auth(t.http().get(`/api/v1${path}`));
  let desk: (r: import('supertest').Test) => import('supertest').Test;
  let ownerExpense = '';

  beforeAll(async () => {
    t = await createTestApp();
    a = await setupShop(t, 'Expense Shop A');
    b = await setupShop(t, 'Expense Shop B');
    const phone = nextPhone();
    await post(a, '/salons/current/members', { phone, full_name: 'Desk', role: 'RECEPTIONIST', temporary_password: 'Desk-pass-1' }).expect(201);
    const login = (await t.http().post('/api/v1/auth/login').send({ phone, password: 'Desk-pass-1' }).expect(200)).body.data;
    desk = bearer(login.tokens.access_token, a.salonId);
  });
  afterAll(async () => { await t.prisma.$disconnect(); await t.app.close(); });

  it('records an expense once even when the request is retried', async () => {
    const body = { branch_id: a.branchId, category: 'rent', amount: '5000', expense_date: yesterday, payment_method: 'bank_transfer', description: 'December rent', idempotency_key: 'exp-key-00001' };
    const e = (await post(a, '/expenses', body).expect(201)).body.data;
    expect(e).toMatchObject({ category: 'rent', amount: '5000', expense_date: yesterday, recorded_by_name: expect.any(String), voided_at: null });
    expect(e.idempotency_key).toBeUndefined();
    ownerExpense = e.id;
    const replay = (await post(a, '/expenses', body).expect(201)).body.data;
    expect(replay.id).toBe(e.id);
    const clash = await post(a, '/expenses', { ...body, amount: '5001' });
    expect(clash.status).toBe(409);
    expect(clash.body.error.code).toBe('IDEMPOTENCY_CONFLICT');
    expect((await post(a, '/expenses', { ...body, idempotency_key: undefined, expense_date: addDays(today, 1) })).status).toBe(422);
    expect((await post(a, '/expenses', { ...body, idempotency_key: undefined, amount: '0' })).status).toBe(400);
  });

  it('lets the front desk record cash expenses and see only its own', async () => {
    const mine = (await desk(t.http().post('/api/v1/expenses')).send({ branch_id: a.branchId, category: 'supplies', amount: '35.5', expense_date: today, payment_method: 'cash' }).expect(201)).body.data;
    expect(mine.recorded_by_name).toBe('Desk');
    const list = (await desk(t.http().get('/api/v1/expenses')).expect(200)).body;
    expect(list.data.map((x: { id: string }) => x.id)).toEqual([mine.id]);
    expect(list.meta.summary.total_amount).toBe('35.50');
    // recording is not cancelling
    expect((await desk(t.http().post(`/api/v1/expenses/${mine.id}/void`)).send({ reason: 'oops' })).status).toBe(403);
  });

  it('totals by category and method; voided entries drop out of totals but can be listed', async () => {
    let list = (await get(a, `/expenses?from=${yesterday}&to=${today}`).expect(200)).body;
    expect(list.meta.summary).toEqual({ total_amount: '5035.50', by_category: { rent: '5000.00', supplies: '35.50' }, by_method: { bank_transfer: '5000.00', cash: '35.50' } });
    expect((await post(a, `/expenses/${ownerExpense}/void`, {})).status).toBe(400);
    await post(a, `/expenses/${ownerExpense}/void`, { reason: 'Entered twice' }).expect(200);
    expect((await post(a, `/expenses/${ownerExpense}/void`, { reason: 'again' })).status).toBe(422);
    list = (await get(a, `/expenses?from=${yesterday}&to=${today}`).expect(200)).body;
    expect(list.data).toHaveLength(1);
    expect(list.meta.summary.total_amount).toBe('35.50');
    list = (await get(a, `/expenses?from=${yesterday}&to=${today}&include_voided=true`).expect(200)).body;
    expect(list.data).toHaveLength(2);
    expect(list.data.find((x: { id: string }) => x.id === ownerExpense)).toMatchObject({ void_reason: 'Entered twice' });
    expect(list.meta.summary.total_amount).toBe('35.50');
  });

  it('feeds cash expenses into the day close', async () => {
    const p = (await get(a, `/cash-closings/preview?date=${today}`).expect(200)).body.data;
    expect(p.cash_expenses).toBe('35.50');
  });

  it('keeps salon B out of salon A expenses', async () => {
    expect((await get(b, '/expenses').expect(200)).body.data).toEqual([]);
    expect((await post(b, `/expenses/${ownerExpense}/void`, { reason: 'not mine' })).status).toBe(404);
    expect((await post(b, '/expenses', { branch_id: a.branchId, category: 'rent', amount: '1', expense_date: today })).status).toBe(404);
    // the same idempotency key in another salon is a different expense
    const e = (await post(b, '/expenses', { branch_id: b.branchId, category: 'rent', amount: '1', expense_date: today, idempotency_key: 'exp-key-00001' }).expect(201)).body.data;
    expect(e.id).not.toBe(ownerExpense);
  });
});
