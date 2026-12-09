import { AddressInfo } from 'net';
import { io, Socket } from 'socket.io-client';
import { TestCtx, asSalon, bearer, createTestApp, nextPhone, registerSalon } from './helpers';
import { Shop, customerLogin, openAllDay, setupShop } from './fixtures';

describe('Queue (integration)', () => {
  let t: TestCtx;
  let s: Shop;
  let port: number;
  const join = (body: Record<string, unknown>) => s.auth(t.http().post('/api/v1/queues/entries')).send({ branch_id: s.branchId, ...body });
  const act = (id: string, action: string) => s.auth(t.http().post(`/api/v1/queues/entries/${id}/${action}`)).send({});
  const current = async () => (await s.auth(t.http().get(`/api/v1/queues/current?branch_id=${s.branchId}`)).expect(200)).body.data;
  const newCustomer = async (name = 'Walk-in') =>
    (await s.auth(t.http().post('/api/v1/customers')).send({ full_name: name, phone: nextPhone() }).expect(201)).body.data.id as string;

  beforeAll(async () => {
    t = await createTestApp();
    await t.app.listen(0);
    port = (t.app.getHttpServer().address() as AddressInfo).port;
    s = await setupShop(t, 'Queue Shop');
    await openAllDay(t, s);
  });
  afterAll(async () => { await t.prisma.$disconnect(); await t.app.close(); });

  it('reports a not-opened queue before the first entry', async () => {
    const q = await current();
    expect(q.status).toBe('not_opened');
  });

  it('customer choice: keeps requested barber, sequential tickets, positions and ETA', async () => {
    const a = (await join({ customer_id: s.customer, service_ids: [s.haircut], requested_staff_id: s.barber1 }).expect(201)).body.data;
    expect(a.ticket_number).toBe(1);
    expect(a.assignment_type).toBe('customer_choice');
    expect(a.requested_staff_id).toBe(s.barber1);
    expect(a.assigned_staff_id).toBe(s.barber1);
    expect(a.position).toBe(1);
    expect(a.estimated_wait_minutes).toBe(0);
    expect(a.services_snapshot[0]).toMatchObject({ service_id: s.haircut, price: '150.00', duration_minutes: 30 });

    const c2 = await newCustomer();
    const b = (await join({ customer_id: c2, service_ids: [s.color], requested_staff_id: s.barber1 }).expect(201)).body.data;
    expect(b.ticket_number).toBe(2);
    expect(b.position).toBe(2);
    expect(b.estimated_wait_minutes).toBe(30);
  });

  it('rejects duplicate active entries for the same customer (BR-Q-2)', async () => {
    const res = await join({ customer_id: s.customer, service_ids: [s.beard] });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('DUPLICATE_QUEUE_ENTRY');
  });

  it('rejects a requested barber who does not provide the service', async () => {
    const c = await newCustomer();
    const res = await join({ customer_id: c, service_ids: [s.color], requested_staff_id: s.barber2 });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('SERVICE_NOT_PROVIDED');
  });

  it('automatic assignment picks the barber with the lowest workload', async () => {
    // barber1 has 90 queued minutes, barber2 none
    const c = await newCustomer();
    const e = (await join({ customer_id: c, service_ids: [s.haircut] }).expect(201)).body.data;
    expect(e.assignment_type).toBe('automatic');
    expect(e.requested_staff_id).toBeNull();
    expect(e.assigned_staff_id).toBe(s.barber2);
    // color is only provided by barber1, so automatic assignment must pick barber1 despite the load
    const c2 = await newCustomer();
    const e2 = (await join({ customer_id: c2, service_ids: [s.color] }).expect(201)).body.data;
    expect(e2.assigned_staff_id).toBe(s.barber1);
    expect(e2.position).toBe(3);
  });

  it('creates a guest customer for walk-ins', async () => {
    const phone = nextPhone();
    const e = (await join({ guest: { full_name: 'Guest', phone }, service_ids: [s.beard] }).expect(201)).body.data;
    expect(e.customer.full_name).toBe('Guest');
    const found = await s.auth(t.http().get(`/api/v1/customers?search=${encodeURIComponent(phone.slice(-8))}`)).expect(200);
    expect(found.body.data.some((c: { id: string }) => c.id === e.customer_id)).toBe(true);
  });

  it('runs the serving flow and recalculates positions; one serving customer per barber', async () => {
    let q = await current();
    const mine = q.entries.filter((e: { assigned_staff_id: string }) => e.assigned_staff_id === s.barber1);
    const [first, second] = mine;
    await act(first.id, 'call').expect(200);
    const started = (await act(first.id, 'start').expect(200)).body.data;
    expect(started.status).toBe('serving');
    expect(started.position).toBeNull();
    const conflict = await act(second.id, 'start');
    expect(conflict.status).toBe(409);
    // invalid transition
    const bad = await act(second.id, 'complete');
    expect(bad.status).toBe(422);
    expect(bad.body.error.code).toBe('INVALID_STATUS_TRANSITION');

    q = await current();
    const secondNow = q.entries.find((e: { id: string }) => e.id === second.id);
    expect(secondNow.position).toBe(1);
    expect(secondNow.estimated_wait_minutes).toBeGreaterThanOrEqual(29);

    await act(first.id, 'complete').expect(200);
    await act(second.id, 'skip').expect(200);
    const detail = (await s.auth(t.http().get(`/api/v1/queues/entries/${first.id}`)).expect(200)).body.data;
    expect(detail.events.map((e: { event_type: string }) => e.event_type)).toEqual(['joined', 'call', 'start', 'complete']);
  });

  it('checks out a served entry into one draft invoice; a repeated checkout returns the same invoice', async () => {
    const cid = await newCustomer('Checkout walk-in');
    const e = (await join({ customer_id: cid, service_ids: [s.haircut], requested_staff_id: s.barber2 }).expect(201)).body.data;
    const early = await s.auth(t.http().post('/api/v1/invoices')).send({ branch_id: s.branchId, queue_entry_id: e.id });
    expect(early.status).toBe(422);
    await act(e.id, 'start').expect(200);
    await act(e.id, 'complete').expect(200);
    const a = (await s.auth(t.http().post('/api/v1/invoices')).send({ branch_id: s.branchId, queue_entry_id: e.id }).expect(201)).body.data;
    expect(a.status).toBe('draft');
    expect(a.customer_id).toBe(cid);
    expect(a.items).toHaveLength(1);
    expect(a.items[0].staff_id).toBe(s.barber2);
    const again = (await s.auth(t.http().post('/api/v1/invoices')).send({ branch_id: s.branchId, queue_entry_id: e.id }).expect(201)).body.data;
    expect(again.id).toBe(a.id);
  });

  it('manual reassignment keeps the requested barber and marks the type', async () => {
    const c = await newCustomer();
    const e = (await join({ customer_id: c, service_ids: [s.beard], requested_staff_id: s.barber1 }).expect(201)).body.data;
    const moved = (await s.auth(t.http().post(`/api/v1/queues/entries/${e.id}/assign`)).send({ staff_id: s.barber2 }).expect(200)).body.data;
    expect(moved.assignment_type).toBe('manual');
    expect(moved.requested_staff_id).toBe(s.barber1);
    expect(moved.assigned_staff_id).toBe(s.barber2);
  });

  it('enqueues a deduplicated "turn approaching" notification', async () => {
    const rows: { dedupe_key: string }[] = await asSalon(t, s.salonId, (tx) => tx.notifications.findMany({ where: { salon_id: s.salonId, type: 'queue_turn_approaching' } }));
    expect(rows.length).toBeGreaterThan(0);
    expect(new Set(rows.map((r) => r.dedupe_key)).size).toBe(rows.length);
  });

  it('paused queues reject new entries', async () => {
    const q = await current();
    await s.auth(t.http().patch(`/api/v1/queues/${q.id}`)).send({ status: 'paused' }).expect(200);
    const c = await newCustomer();
    const res = await join({ customer_id: c, service_ids: [s.beard] });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('QUEUE_CLOSED');
    await s.auth(t.http().patch(`/api/v1/queues/${q.id}`)).send({ status: 'open' }).expect(200);
  });

  it('barbers may only serve their own entries', async () => {
    const phone = nextPhone();
    const invite = await s.auth(t.http().post('/api/v1/salons/current/members')).send({ phone, full_name: 'Mostafa', role: 'BARBER', temporary_password: 'Temp-pass-1' }).expect(201);
    const userId = invite.body.data.user_id ?? invite.body.data.user?.id;
    await s.auth(t.http().patch(`/api/v1/staff/${s.barber2}`)).send({ user_id: userId }).expect(200);
    const login = await t.http().post('/api/v1/auth/login').send({ phone, password: 'Temp-pass-1' }).expect(200);
    const barber = bearer(login.body.data.tokens.access_token, s.salonId);

    const q = await current();
    const other = q.entries.find((e: { assigned_staff_id: string; status: string }) => e.assigned_staff_id === s.barber1 && e.status === 'waiting');
    const own = q.entries.find((e: { assigned_staff_id: string; status: string }) => e.assigned_staff_id === s.barber2 && e.status === 'waiting');
    await barber(t.http().post(`/api/v1/queues/entries/${other.id}/call`)).send({}).expect(403);
    await barber(t.http().post(`/api/v1/queues/entries/${own.id}/call`)).send({}).expect(200);
    // barbers cannot add walk-ins or reassign
    await barber(t.http().post('/api/v1/queues/entries')).send({ branch_id: s.branchId, customer_id: s.customer, service_ids: [s.beard] }).expect(403);
  });

  it('customer app: join, track over websocket and cancel; other customers cannot see the entry', async () => {
    const me = await customerLogin(t, s.salonId);
    const entry = (await me.auth(t.http().post('/api/v1/customer/queue')).send({ branch_id: s.branchId, service_ids: [s.haircut] }).expect(201)).body.data;
    expect(entry.source).toBe('customer_app');

    const view = (await me.auth(t.http().get(`/api/v1/customer/queue/${entry.id}`)).expect(200)).body.data;
    expect(view).toHaveProperty('people_ahead');
    expect(view).not.toHaveProperty('customer');
    const list = (await me.auth(t.http().get('/api/v1/customer/queue')).expect(200)).body.data;
    expect(list.map((e: { id: string }) => e.id)).toEqual([entry.id]);

    const other = await customerLogin(t, s.salonId);
    await other.auth(t.http().get(`/api/v1/customer/queue/${entry.id}`)).expect(404);
    await other.auth(t.http().post(`/api/v1/customer/queue/${entry.id}/cancel`)).expect(404);

    // realtime: subscribe and receive an update when staff act on the queue
    const socket: Socket = io(`http://127.0.0.1:${port}/queue`, { auth: { customer_token: me.token }, transports: ['websocket'] });
    await new Promise<void>((resolve, reject) => { socket.on('connect', () => resolve()); socket.on('connect_error', reject); });
    const ack = await socket.emitWithAck('subscribe_entry', { entry_id: entry.id });
    expect(ack).toEqual({ ok: true });
    const otherSocket: Socket = io(`http://127.0.0.1:${port}/queue`, { auth: { customer_token: other.token }, transports: ['websocket'] });
    await new Promise<void>((resolve) => otherSocket.on('connect', () => resolve()));
    expect(await otherSocket.emitWithAck('subscribe_entry', { entry_id: entry.id })).toEqual({ ok: false, error: 'NOT_FOUND' });

    const updated = new Promise((resolve) => socket.once('queue.entry.updated', resolve));
    await me.auth(t.http().post(`/api/v1/customer/queue/${entry.id}/cancel`)).expect(200);
    await expect(updated).resolves.toEqual({ entry_id: entry.id });
    socket.close();
    otherSocket.close();
  });

  it('staff sockets need a membership of the salon', async () => {
    const other = await registerSalon(t, 'Other Queue Salon');
    const ok: Socket = io(`http://127.0.0.1:${port}/queue`, { auth: { token: s.token, salon_id: s.salonId }, transports: ['websocket'] });
    await new Promise<void>((resolve) => ok.on('connect', () => resolve()));
    expect(await ok.emitWithAck('subscribe_branch', { branch_id: s.branchId })).toEqual({ ok: true });
    const update = new Promise((resolve) => ok.once('queue.updated', resolve));
    const c = await newCustomer();
    await join({ customer_id: c, service_ids: [s.beard] }).expect(201);
    await expect(update).resolves.toMatchObject({ branch_id: s.branchId });
    ok.close();

    const bad: Socket = io(`http://127.0.0.1:${port}/queue`, { auth: { token: other.token, salon_id: s.salonId }, transports: ['websocket'] });
    await new Promise<void>((resolve) => bad.on('disconnect', () => resolve()));
    bad.close();
  });

  it('tenant isolation: another salon cannot read or act on this queue', async () => {
    const other = await registerSalon(t, 'Queue Intruder');
    const q = await current();
    await other.auth(t.http().get(`/api/v1/queues/entries/${q.entries[0].id}`)).expect(404);
    await other.auth(t.http().post(`/api/v1/queues/entries/${q.entries[0].id}/call`)).send({}).expect(404);
    const res = await other.auth(t.http().post('/api/v1/queues/entries')).send({ branch_id: s.branchId, customer_id: s.customer, service_ids: [s.beard] });
    expect([403, 404, 422]).toContain(res.status);
  });
});
