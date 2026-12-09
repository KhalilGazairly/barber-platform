import { TestCtx, asSalon, bearer, createTestApp, nextPhone, registerSalon } from './helpers';
import { Shop, TZ, at, customerLogin, futureDate, setupShop } from './fixtures';
import { addDays, localDate } from '../src/common/utils/time';

describe('POS, commissions, loyalty & memberships (integration)', () => {
  let t: TestCtx;
  let s: Shop;
  const today = localDate(new Date(), TZ);
  const post = (path: string, body: Record<string, unknown> = {}) => s.auth(t.http().post(`/api/v1${path}`)).send(body);
  const get = (path: string) => s.auth(t.http().get(`/api/v1${path}`));

  /** Books, checks in, starts and completes an appointment, then checks it out. */
  async function completedCheckout(serviceIds: string[], time: string, day = futureDate(2)) {
    const a = (await post('/appointments', { branch_id: s.branchId, customer_id: s.customer, staff_id: s.barber1, service_ids: serviceIds, starts_at: at(day, time) }).expect(201)).body.data;
    for (const step of ['check-in', 'start', 'complete']) await post(`/appointments/${a.id}/${step}`).expect(200);
    return (await post(`/appointments/${a.id}/checkout`).expect(201)).body.data;
  }

  beforeAll(async () => {
    t = await createTestApp();
    s = await setupShop(t, 'POS Shop');
    const from = addDays(today, -30);
    await post('/commission-rules', { calculation_type: 'percentage', value: '10', effective_from: from }).expect(201);
    await post('/commission-rules', { staff_id: s.barber1, calculation_type: 'percentage', value: '20', effective_from: from }).expect(201);
    await post('/commission-rules', { staff_id: s.barber1, service_id: s.haircut, calculation_type: 'fixed', value: '30', effective_from: from }).expect(201);
    await s.auth(t.http().put('/api/v1/loyalty/program')).send({ is_active: true, earn_type: 'per_amount', points_per_amount_unit: 1, amount_unit: '10' }).expect(200);
  });
  afterAll(async () => { await t.prisma.$disconnect(); await t.app.close(); });

  it('rejects overlapping commission rules of the same scope (BR-M-2)', async () => {
    const res = await post('/commission-rules', { staff_id: s.barber1, calculation_type: 'percentage', value: '25', effective_from: today });
    expect(res.status).toBe(409);
  });

  let invoiceId: string;

  it('checks out an appointment into a draft invoice with snapshots', async () => {
    const inv = await completedCheckout([s.haircut, s.beard], '10:00');
    invoiceId = inv.id;
    expect(inv.status).toBe('draft');
    expect(inv.invoice_number).toBeNull();
    expect(inv.items).toHaveLength(2);
    expect(inv.items.every((i: { staff_id: string }) => i.staff_id === s.barber1)).toBe(true);
    expect(inv.total).toBe('230');
    expect(inv.customer.id).toBe(s.customer);
    // the same appointment cannot get a second live invoice
    const again = await post(`/appointments/${inv.appointment_id}/checkout`).expect(201);
    expect(again.body.data.id).toBe(inv.id);
  });

  it('refuses payment before issue, then issues with a gapless number and locks items', async () => {
    const early = await post(`/invoices/${invoiceId}/payments`, { method: 'cash', amount: '10' });
    expect(early.status).toBe(422);
    const inv = (await post(`/invoices/${invoiceId}/issue`).expect(200)).body.data;
    expect(inv.status).toBe('issued');
    expect(inv.invoice_number).toBe('INV-000001');
    const edit = await post(`/invoices/${invoiceId}/items`, { items: [{ item_type: 'custom', description: 'x', unit_price: '5' }] });
    expect(edit.status).toBe(422);
    expect(edit.body.error.code).toBe('INVOICE_NOT_EDITABLE');
    // the DB trigger also blocks item changes on non-draft invoices
    await expect(asSalon(t, s.salonId, (tx) => tx.invoice_items.updateMany({ where: { invoice_id: invoiceId }, data: { unit_price: 1 } }))).rejects.toThrow();
  });

  it('takes split, partial and idempotent payments without overpaying', async () => {
    const p1 = (await post(`/invoices/${invoiceId}/payments`, { method: 'cash', amount: '100', idempotency_key: 'pay-key-0001' }).expect(201)).body.data;
    expect(p1.invoice.status).toBe('partially_paid');
    expect(p1.invoice.balance_due).toBe('130.00');
    const replay = (await post(`/invoices/${invoiceId}/payments`, { method: 'cash', amount: '100', idempotency_key: 'pay-key-0001' }).expect(201)).body.data;
    expect(replay.replayed).toBe(true);
    expect(replay.payment.id).toBe(p1.payment.id);
    const mismatch = await post(`/invoices/${invoiceId}/payments`, { method: 'card', amount: '50', idempotency_key: 'pay-key-0001' });
    expect(mismatch.body.error.code).toBe('IDEMPOTENCY_CONFLICT');
    const over = await post(`/invoices/${invoiceId}/payments`, { method: 'card', amount: '200' });
    expect(over.status).toBe(422);
    expect(over.body.error.code).toBe('PAYMENT_EXCEEDS_BALANCE');
    const p2 = (await post(`/invoices/${invoiceId}/payments`, { method: 'mobile_wallet', amount: '130', reference: 'VF-123' }).expect(201)).body.data;
    expect(p2.invoice.status).toBe('paid');
    expect(p2.invoice.payments).toHaveLength(2);
  });

  it('generates commissions with the rule priority and snapshots', async () => {
    const res = (await get(`/staff/${s.barber1}/commissions?from=${today}&to=${today}`).expect(200)).body.data;
    // haircut: barber+service fixed 30; beard: barber default 20% of 80 = 16
    expect(res.totals.earned).toBe('46.00');
    const haircut = res.transactions.find((x: { rate_value: string }) => x.rate_value === '30');
    expect(haircut.rule_snapshot.scope).toBe('staff_service');
    expect(haircut.calculation_type).toBe('fixed');
  });

  it('awards loyalty points once', async () => {
    const l = (await get(`/customers/${s.customer}/loyalty`).expect(200)).body.data;
    expect(l.balance).toBe(23);
  });

  it('refunds partially then fully, reversing commission and points proportionally', async () => {
    const over = await post(`/invoices/${invoiceId}/refunds`, { amount: '231', method: 'cash', reason: 'oops' });
    expect(over.status).toBe(422);
    expect(over.body.error.code).toBe('REFUND_EXCEEDS_BALANCE');

    const r1 = (await post(`/invoices/${invoiceId}/refunds`, { amount: '115', method: 'cash', reason: 'Unhappy with beard', idempotency_key: 'refund-key-01' }).expect(201)).body.data;
    expect(r1.invoice.status).toBe('partially_refunded');
    const replay = (await post(`/invoices/${invoiceId}/refunds`, { amount: '115', method: 'cash', reason: 'Unhappy with beard', idempotency_key: 'refund-key-01' }).expect(201)).body.data;
    expect(replay.replayed).toBe(true);
    let c = (await get(`/staff/${s.barber1}/commissions?from=${today}&to=${today}`).expect(200)).body.data;
    expect(c.totals.reversed).toBe('-23.00');
    expect((await get(`/customers/${s.customer}/loyalty`).expect(200)).body.data.balance).toBe(12);

    const r2 = (await post(`/invoices/${invoiceId}/refunds`, { amount: '115', method: 'card', reason: 'Full refund' }).expect(201)).body.data;
    expect(r2.invoice.status).toBe('refunded');
    expect(r2.invoice.refundable).toBe('0.00');
    c = (await get(`/staff/${s.barber1}/commissions?from=${today}&to=${today}`).expect(200)).body.data;
    expect(c.totals.net).toBe('0.00');
    expect((await get(`/customers/${s.customer}/loyalty`).expect(200)).body.data.balance).toBe(0);
    // financial rows are never deleted or edited
    await expect(asSalon(t, s.salonId, (tx) => tx.payments.deleteMany({ where: { invoice_id: invoiceId } }))).rejects.toThrow();
    const voidPaid = await post(`/invoices/${invoiceId}/void`, { reason: 'x' });
    expect(voidPaid.status).toBe(422);
  });

  it('handles concurrent payments without exceeding the total', async () => {
    const inv = await completedCheckout([s.beard], '13:00');
    await post(`/invoices/${inv.id}/issue`).expect(200);
    const results = await Promise.all(Array.from({ length: 6 }, () => post(`/invoices/${inv.id}/payments`, { method: 'cash', amount: '80' })));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 422)).toHaveLength(5);
    const after = (await get(`/invoices/${inv.id}`).expect(200)).body.data;
    expect(after.amount_paid).toBe('80');
    expect(after.payments).toHaveLength(1);
  });

  it('sells products against branch stock and restores it on void', async () => {
    const product = (await post('/products', { name_ar: 'شمع شعر', price: '120', sku: 'WAX-1' }).expect(201)).body.data;
    const draft = (await post('/invoices', { branch_id: s.branchId, items: [{ item_type: 'product', product_id: product.id, quantity: 2 }] }).expect(201)).body.data;
    expect(draft.total).toBe('240');
    const noStock = await post(`/invoices/${draft.id}/issue`);
    expect(noStock.status).toBe(422);
    expect(noStock.body.error.code).toBe('INSUFFICIENT_STOCK');

    await post('/inventory/adjustments', { branch_id: s.branchId, product_id: product.id, type: 'purchase', quantity_change: 5, unit_cost: '60' }).expect(201);
    const issued = (await post(`/invoices/${draft.id}/issue`).expect(200)).body.data;
    expect(issued.invoice_number).toMatch(/^INV-\d{6}$/);
    let stock = (await get(`/inventory?branch_id=${s.branchId}`).expect(200)).body.data;
    expect(stock.find((r: { product_id: string }) => r.product_id === product.id).quantity_on_hand).toBe('3');
    const negative = await post('/inventory/adjustments', { branch_id: s.branchId, product_id: product.id, type: 'adjustment', quantity_change: -4 });
    expect(negative.body.error.code).toBe('INSUFFICIENT_STOCK');

    await post(`/invoices/${draft.id}/void`, { reason: 'Customer changed mind' }).expect(200);
    stock = (await get(`/inventory?branch_id=${s.branchId}`).expect(200)).body.data;
    expect(stock.find((r: { product_id: string }) => r.product_id === product.id).quantity_on_hand).toBe('5');
  });

  it('numbers voided drafts so the sequence stays gapless', async () => {
    const d = (await post('/invoices', { branch_id: s.branchId, items: [{ item_type: 'custom', description: 'Tip jar', unit_price: '20' }] }).expect(201)).body.data;
    const v = (await post(`/invoices/${d.id}/void`, { reason: 'Mistake' }).expect(200)).body.data;
    expect(v.status).toBe('voided');
    expect(v.invoice_number).toMatch(/^INV-\d{6}$/);
    const numbers: string[] = await asSalon(t, s.salonId, async (tx) =>
      (await tx.invoices.findMany({ where: { invoice_number: { not: null } }, select: { invoice_number: true } })).map((r: { invoice_number: string }) => r.invoice_number));
    const ns = numbers.map((n) => Number(n.slice(4))).sort((a, b) => a - b);
    expect(ns).toEqual(Array.from({ length: ns.length }, (_, i) => i + 1));
  });

  it('applies VAT from settings as a snapshot', async () => {
    await s.auth(t.http().patch('/api/v1/salons/current/settings')).send({ tax_enabled: true, tax_rate: 14, prices_include_tax: false }).expect(200);
    const d = (await post('/invoices', { branch_id: s.branchId, items: [{ item_type: 'custom', description: 'Styling', unit_price: '100' }] }).expect(201)).body.data;
    expect(d.tax_total).toBe('14');
    expect(d.total).toBe('114');
    await s.auth(t.http().patch('/api/v1/salons/current/settings')).send({ tax_enabled: false }).expect(200);
    await post(`/invoices/${d.id}/void`, { reason: 'test' }).expect(200);
  });

  it('redeems rewards from the customer app and applies them at the POS', async () => {
    const reward = (await post('/loyalty/rewards', { name_ar: 'خصم ٥٠', reward_type: 'discount_amount', discount_value: '50', points_cost: 20 }).expect(201)).body.data;
    const me = await customerLogin(t, s.salonId);
    const poor = await me.auth(t.http().post('/api/v1/customer/loyalty/redeem')).send({ reward_id: reward.id });
    expect(poor.status).toBe(422);
    expect(poor.body.error.code).toBe('INSUFFICIENT_POINTS');

    await post('/loyalty/adjust', { customer_id: me.customerId, points: 25, reason: 'Welcome bonus' }).expect(201);
    const code = (await me.auth(t.http().post('/api/v1/customer/loyalty/redeem')).send({ reward_id: reward.id, idempotency_key: 'redeem-key-1' }).expect(201)).body.data;
    expect(code.code).toHaveLength(8);
    const again = (await me.auth(t.http().post('/api/v1/customer/loyalty/redeem')).send({ reward_id: reward.id, idempotency_key: 'redeem-key-1' }).expect(201)).body.data;
    expect(again.id).toBe(code.id);
    const view = (await me.auth(t.http().get('/api/v1/customer/loyalty/rewards')).expect(200)).body.data;
    expect(view.balance).toBe(5);

    const d = (await post('/invoices', { branch_id: s.branchId, customer_id: me.customerId, items: [{ item_type: 'service', service_id: s.haircut, staff_id: s.barber2 }] }).expect(201)).body.data;
    // another customer's invoice cannot use the code
    const other = (await post('/invoices', { branch_id: s.branchId, customer_id: s.customer, items: [{ item_type: 'service', service_id: s.haircut }] }).expect(201)).body.data;
    expect((await post(`/invoices/${other.id}/apply-reward`, { code: code.code })).status).toBe(422);
    const applied = (await post(`/invoices/${d.id}/apply-reward`, { code: code.code }).expect(200)).body.data;
    expect(applied.total).toBe('100');
    expect(applied.discount_total).toBe('50');
    expect((await post(`/invoices/${d.id}/apply-reward`, { code: code.code })).status).toBe(422);
    await post(`/invoices/${other.id}/void`, { reason: 'test' }).expect(200);
  });

  it('sells memberships through the POS and enforces usage limits', async () => {
    const plan = (await post('/memberships/plans', { name_ar: 'باقة شهرية', price: '250', duration_days: 30, items: [{ service_id: s.haircut, quantity: 2 }, { service_id: s.beard, quantity: null }] }).expect(201)).body.data;
    const inv = (await post(`/customers/${s.customer}/memberships`, { plan_id: plan.id, branch_id: s.branchId }).expect(201)).body.data;
    expect(inv.status).toBe('issued');
    expect((await get(`/customers/${s.customer}/memberships`).expect(200)).body.data).toHaveLength(0);
    await post(`/invoices/${inv.id}/payments`, { method: 'card', amount: '250' }).expect(201);
    const [m] = (await get(`/customers/${s.customer}/memberships`).expect(200)).body.data;
    expect(m.status).toBe('active');
    expect(m.is_current).toBe(true);
    expect(m.plan_snapshot.price).toBe('250.00');

    await post(`/memberships/${m.id}/use`, { service_id: s.haircut, idempotency_key: 'use-key-0001' }).expect(200);
    await post(`/memberships/${m.id}/use`, { service_id: s.haircut, idempotency_key: 'use-key-0001' }).expect(200); // replay
    const second = (await post(`/memberships/${m.id}/use`, { service_id: s.haircut }).expect(200)).body.data;
    expect(second.entitlements.find((e: { service_id: string }) => e.service_id === s.haircut).remaining).toBe(0);
    const third = await post(`/memberships/${m.id}/use`, { service_id: s.haircut });
    expect(third.status).toBe(422);
    expect(third.body.error.code).toBe('MEMBERSHIP_LIMIT_REACHED');
    await post(`/memberships/${m.id}/use`, { service_id: s.beard, quantity: 5 }).expect(200); // unlimited
    expect((await post(`/memberships/${m.id}/use`, { service_id: s.color })).body.error.code).toBe('SERVICE_NOT_PROVIDED');
  });

  it('settles commission payouts once per transaction', async () => {
    const inv = await completedCheckout([s.haircut], '16:00');
    await post(`/invoices/${inv.id}/issue`).expect(200);
    await post(`/invoices/${inv.id}/payments`, { method: 'cash', amount: '150' }).expect(201);
    const before = (await get(`/staff/${s.barber1}/commissions?from=${today}&to=${today}`).expect(200)).body.data;
    const payout = (await post('/commission-payouts', { staff_id: s.barber1, period_start: today, period_end: today, idempotency_key: 'payout-key-1' }).expect(201)).body.data;
    expect(payout.total_amount).toBe(before.totals.unpaid.replace(/\.00$/, ''));
    expect((await post('/commission-payouts', { staff_id: s.barber1, period_start: today, period_end: today })).status).toBe(422);
    const after = (await get(`/staff/${s.barber1}/commissions?from=${today}&to=${today}`).expect(200)).body.data;
    expect(after.totals.unpaid).toBe('0.00');
    await post(`/commission-payouts/${payout.id}/void`, { reason: 'Wrong period' }).expect(200);
    const reopened = (await get(`/staff/${s.barber1}/commissions?from=${today}&to=${today}`).expect(200)).body.data;
    expect(reopened.totals.unpaid).toBe(before.totals.unpaid);
  });

  it('records and voids expenses', async () => {
    const e = (await post('/expenses', { branch_id: s.branchId, category: 'rent', amount: '5000', expense_date: today }).expect(201)).body.data;
    await post('/expenses', { category: 'utilities', amount: '300.50', expense_date: today }).expect(201);
    let list = (await get(`/expenses?from=${today}&to=${today}`).expect(200)).body;
    expect(list.meta.summary.total_amount).toBe('5300.50');
    await post(`/expenses/${e.id}/void`, { reason: 'Duplicate' }).expect(200);
    list = (await get(`/expenses?from=${today}&to=${today}`).expect(200)).body;
    expect(list.meta.summary.total_amount).toBe('300.50');
  });

  it('lists payments with a per-method summary', async () => {
    const res = (await get('/payments').expect(200)).body;
    expect(Number(res.meta.summary.cash)).toBeGreaterThan(0);
    expect(res.meta.total).toBeGreaterThan(3);
  });

  it('barbers see only their own commissions and no POS', async () => {
    const phone = nextPhone();
    const invite = await post('/salons/current/members', { phone, full_name: 'Ahmed', role: 'BARBER', temporary_password: 'Temp-pass-1' }).expect(201);
    await s.auth(t.http().patch(`/api/v1/staff/${s.barber1}`)).send({ user_id: invite.body.data.user_id ?? invite.body.data.user?.id }).expect(200);
    const login = await t.http().post('/api/v1/auth/login').send({ phone, password: 'Temp-pass-1' }).expect(200);
    const barber = bearer(login.body.data.tokens.access_token, s.salonId);
    await barber(t.http().get(`/api/v1/staff/${s.barber1}/commissions?from=${today}&to=${today}`)).expect(200);
    await barber(t.http().get(`/api/v1/staff/${s.barber2}/commissions?from=${today}&to=${today}`)).expect(403);
    await barber(t.http().get('/api/v1/invoices')).expect(403);
    await barber(t.http().post('/api/v1/commission-rules')).send({ calculation_type: 'fixed', value: '1', effective_from: today }).expect(403);
  });

  it('tenant isolation: salon B cannot read, pay or refund salon A invoices', async () => {
    const B = await registerSalon(t, 'POS Intruder');
    await B.auth(t.http().get(`/api/v1/invoices/${invoiceId}`)).expect(404);
    await B.auth(t.http().post(`/api/v1/invoices/${invoiceId}/payments`)).send({ method: 'cash', amount: '1' }).expect(404);
    await B.auth(t.http().post(`/api/v1/invoices/${invoiceId}/refunds`)).send({ method: 'cash', amount: '1', reason: 'x' }).expect(404);
    const list = (await B.auth(t.http().get('/api/v1/invoices')).expect(200)).body;
    expect(list.meta.total).toBe(0);
    // B cannot reference A's customer or service in its own invoice
    const res = await B.auth(t.http().post('/api/v1/invoices')).send({ branch_id: B.branchId, customer_id: s.customer, items: [] });
    expect(res.status).toBe(404);
    const res2 = await B.auth(t.http().post('/api/v1/invoices')).send({ branch_id: B.branchId, items: [{ item_type: 'service', service_id: s.haircut }] });
    expect(res2.status).toBe(422);
  });
});
