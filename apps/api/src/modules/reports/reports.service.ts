import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PLATFORM_DEFAULTS } from '@barber/configuration';
import { DashboardQuery, ReportRangeQuery } from '@barber/validation';
import { TenantContext } from '../../common/auth-context';
import { addDays, localDate, zonedMinutesToUtc } from '../../common/utils/time';
import { TenantDb, Tx } from '../../database/tenant-db.service';
import { assertBranchAccess } from '../branches/branches.service';

const TZ = PLATFORM_DEFAULTS.timezone;
/** Invoices that count as sales: issued and not voided. */
const SOLD = Prisma.sql`('issued','partially_paid','paid','partially_refunded','refunded')`;

type Row = Record<string, unknown>;
const num = (v: unknown) => (v === null || v === undefined ? '0.00' : Number(v).toFixed(2));

/**
 * Read-only reporting. All figures are computed in PostgreSQL with NUMERIC
 * arithmetic inside the tenant's RLS context; days are Cairo business days.
 * Revenue is reported both as sales (issued invoices) and cash basis
 * (payments − refunds); profit = net collected − expenses − commissions.
 */
@Injectable()
export class ReportsService {
  constructor(private readonly db: TenantDb) {}

  private scope(ctx: TenantContext, branchId?: string): string | null {
    if (branchId) assertBranchAccess(ctx, branchId);
    return ctx.branchId ?? branchId ?? null;
  }

  private range(from: string, to: string) {
    return { start: zonedMinutesToUtc(from, 0, TZ), end: zonedMinutesToUtc(addDays(to, 1), 0, TZ) };
  }

  private branchCond(alias: string, branchId: string | null) {
    return branchId ? Prisma.sql`AND ${Prisma.raw(alias)}.branch_id = ${branchId}::uuid` : Prisma.empty;
  }

  dashboard(ctx: TenantContext, q: DashboardQuery) {
    const branchId = this.scope(ctx, q.branch_id);
    const day = q.date ?? localDate(new Date(), TZ);
    const { start, end } = this.range(day, day);
    const b = (a: string) => this.branchCond(a, branchId);
    return this.db.run(ctx.db, async (tx) => {
      const [sales] = await tx.$queryRaw<Row[]>`
        SELECT count(*)::int AS invoices, coalesce(sum(i.total),0)::text AS sales, coalesce(avg(i.total),0)::text AS avg_ticket
          FROM invoices i WHERE i.status IN ${SOLD} AND i.issued_at >= ${start} AND i.issued_at < ${end} ${b('i')}`;
      const collected = await tx.$queryRaw<Row[]>`
        SELECT p.method::text AS method, sum(p.amount)::text AS amount FROM payments p
         WHERE p.received_at >= ${start} AND p.received_at < ${end} ${b('p')} GROUP BY p.method`;
      const [refunds] = await tx.$queryRaw<Row[]>`
        SELECT coalesce(sum(r.amount),0)::text AS amount FROM refunds r WHERE r.refunded_at >= ${start} AND r.refunded_at < ${end} ${b('r')}`;
      const appts = await tx.$queryRaw<Row[]>`
        SELECT a.status::text AS status, count(*)::int AS n FROM appointments a
         WHERE a.starts_at >= ${start} AND a.starts_at < ${end} ${b('a')} GROUP BY a.status`;
      const queue = await tx.$queryRaw<Row[]>`
        SELECT e.status::text AS status, count(*)::int AS n FROM queue_entries e JOIN queues q ON q.id = e.queue_id
         WHERE q.queue_date = ${day}::date ${b('e')} GROUP BY e.status`;
      const [customers] = await tx.$queryRaw<Row[]>`
        SELECT count(*)::int AS n FROM customers c WHERE c.created_at >= ${start} AND c.created_at < ${end} AND c.deleted_at IS NULL`;
      const topServices = await tx.$queryRaw<Row[]>`
        SELECT it.service_id::text AS service_id, it.description_ar AS name, count(*)::int AS count, sum(it.line_total)::text AS revenue
          FROM invoice_items it JOIN invoices i ON i.id = it.invoice_id
         WHERE it.item_type = 'service' AND i.status IN ${SOLD} AND i.issued_at >= ${start} AND i.issued_at < ${end} ${b('i')}
         GROUP BY it.service_id, it.description_ar ORDER BY count(*) DESC LIMIT 5`;
      const upcoming = await tx.appointments.findMany({
        where: { salon_id: ctx.salonId, ...(branchId ? { branch_id: branchId } : {}), status: { in: ['pending', 'confirmed', 'checked_in'] }, starts_at: { gte: new Date(), lt: end } },
        orderBy: { starts_at: 'asc' }, take: 10,
        select: { id: true, starts_at: true, status: true, staff: { select: { display_name: true } }, customers_appointments_salon_id_customer_idTocustomers: { select: { full_name: true } } },
      });
      const collectedTotal = collected.reduce((s, r) => s + Number(r.amount), 0);
      return {
        date: day, branch_id: branchId,
        sales: { invoices: sales.invoices, total: num(sales.sales), average_ticket: num(sales.avg_ticket) },
        collected: { by_method: Object.fromEntries(collected.map((r) => [r.method, num(r.amount)])), total: num(collectedTotal), refunds: num(refunds.amount), net: num(collectedTotal - Number(refunds.amount)) },
        appointments: Object.fromEntries(appts.map((r) => [r.status, r.n])),
        queue: Object.fromEntries(queue.map((r) => [r.status, r.n])),
        new_customers: customers.n,
        top_services: topServices.map((r) => ({ ...r, revenue: num(r.revenue) })),
        upcoming: upcoming.map(({ customers_appointments_salon_id_customer_idTocustomers: c, staff, ...a }) => ({ ...a, staff_name: staff.display_name, customer_name: c.full_name })),
      };
    });
  }

  sales(ctx: TenantContext, q: ReportRangeQuery) {
    const branchId = this.scope(ctx, q.branch_id);
    const { start, end } = this.range(q.from, q.to);
    const b = (a: string) => this.branchCond(a, branchId);
    return this.db.run(ctx.db, async (tx) => {
      const days = await tx.$queryRaw<Row[]>`
        WITH d AS (SELECT generate_series(${q.from}::date, ${q.to}::date, interval '1 day')::date AS day),
        s AS (SELECT (i.issued_at AT TIME ZONE ${TZ})::date AS day, count(*)::int AS invoices, sum(i.subtotal) AS gross,
                     sum(i.discount_total) AS discounts, sum(i.tax_total) AS tax, sum(i.total) AS sales
                FROM invoices i WHERE i.status IN ${SOLD} AND i.issued_at >= ${start} AND i.issued_at < ${end} ${b('i')} GROUP BY 1),
        p AS (SELECT (p.received_at AT TIME ZONE ${TZ})::date AS day, sum(p.amount) AS collected,
                     sum(p.amount) FILTER (WHERE p.method = 'cash') AS cash, sum(p.amount) FILTER (WHERE p.method = 'card') AS card,
                     sum(p.amount) FILTER (WHERE p.method = 'mobile_wallet') AS mobile_wallet, sum(p.amount) FILTER (WHERE p.method = 'bank_transfer') AS bank_transfer
                FROM payments p WHERE p.received_at >= ${start} AND p.received_at < ${end} ${b('p')} GROUP BY 1),
        r AS (SELECT (r.refunded_at AT TIME ZONE ${TZ})::date AS day, sum(r.amount) AS refunds
                FROM refunds r WHERE r.refunded_at >= ${start} AND r.refunded_at < ${end} ${b('r')} GROUP BY 1),
        e AS (SELECT x.expense_date AS day, sum(x.amount) AS expenses FROM expenses x
               WHERE x.voided_at IS NULL AND x.expense_date BETWEEN ${q.from}::date AND ${q.to}::date ${b('x')} GROUP BY 1),
        c AS (SELECT (t.earned_at AT TIME ZONE ${TZ})::date AS day, sum(t.amount) AS commissions
                FROM commission_transactions t WHERE t.earned_at >= ${start} AND t.earned_at < ${end} ${b('t')} GROUP BY 1)
        SELECT d.day::text AS date, coalesce(s.invoices,0) AS invoices,
               coalesce(s.gross,0)::text AS gross, coalesce(s.discounts,0)::text AS discounts, coalesce(s.tax,0)::text AS tax, coalesce(s.sales,0)::text AS sales,
               coalesce(p.collected,0)::text AS collected, coalesce(p.cash,0)::text AS cash, coalesce(p.card,0)::text AS card,
               coalesce(p.mobile_wallet,0)::text AS mobile_wallet, coalesce(p.bank_transfer,0)::text AS bank_transfer,
               coalesce(r.refunds,0)::text AS refunds, coalesce(e.expenses,0)::text AS expenses, coalesce(c.commissions,0)::text AS commissions,
               (coalesce(p.collected,0) - coalesce(r.refunds,0))::text AS net_collected,
               (coalesce(p.collected,0) - coalesce(r.refunds,0) - coalesce(e.expenses,0) - coalesce(c.commissions,0))::text AS net_profit
          FROM d LEFT JOIN s USING (day) LEFT JOIN p USING (day) LEFT JOIN r USING (day) LEFT JOIN e USING (day) LEFT JOIN c USING (day)
         ORDER BY d.day`;
      const keys = ['gross', 'discounts', 'tax', 'sales', 'collected', 'cash', 'card', 'mobile_wallet', 'bank_transfer', 'refunds', 'expenses', 'commissions', 'net_collected', 'net_profit'];
      const totals: Record<string, string | number> = Object.fromEntries(keys.map((k) => [k, days.reduce((s, d) => s.plus(String(d[k])), new Prisma.Decimal(0)).toFixed(2)]));
      totals.invoices = days.reduce((s, d) => s + Number(d.invoices), 0);
      return { from: q.from, to: q.to, branch_id: branchId, totals, days: days.map((d) => Object.fromEntries(Object.entries(d).map(([k, v]) => [k, keys.includes(k) ? num(v) : v]))) };
    });
  }

  staffPerformance(ctx: TenantContext, q: ReportRangeQuery) {
    const branchId = this.scope(ctx, q.branch_id);
    const { start, end } = this.range(q.from, q.to);
    const b = (a: string) => this.branchCond(a, branchId);
    return this.db.run(ctx.db, async (tx) => {
      const rows = await tx.$queryRaw<Row[]>`
        SELECT s.id::text AS staff_id, s.display_name,
          (SELECT count(*) FROM invoice_items it JOIN invoices i ON i.id = it.invoice_id
            WHERE it.staff_id = s.id AND it.item_type = 'service' AND i.status IN ${SOLD} AND i.issued_at >= ${start} AND i.issued_at < ${end} ${b('i')})::int AS services,
          (SELECT coalesce(sum(it.line_total),0) FROM invoice_items it JOIN invoices i ON i.id = it.invoice_id
            WHERE it.staff_id = s.id AND i.status IN ${SOLD} AND i.issued_at >= ${start} AND i.issued_at < ${end} ${b('i')})::text AS revenue,
          (SELECT coalesce(sum(t.amount),0) FROM commission_transactions t
            WHERE t.staff_id = s.id AND t.earned_at >= ${start} AND t.earned_at < ${end} ${b('t')})::text AS commission,
          (SELECT count(*) FROM appointments a WHERE a.staff_id = s.id AND a.status = 'completed' AND a.starts_at >= ${start} AND a.starts_at < ${end} ${b('a')})::int AS completed_appointments,
          (SELECT count(*) FROM appointments a WHERE a.staff_id = s.id AND a.status = 'no_show' AND a.starts_at >= ${start} AND a.starts_at < ${end} ${b('a')})::int AS no_shows,
          (SELECT count(*) FROM queue_entries e WHERE e.assigned_staff_id = s.id AND e.status = 'completed' AND e.completed_at >= ${start} AND e.completed_at < ${end} ${b('e')})::int AS walk_ins_served,
          (SELECT round(avg(rv.rating), 2) FROM reviews rv WHERE rv.staff_id = s.id AND rv.created_at >= ${start} AND rv.created_at < ${end})::text AS average_rating
          FROM staff s
         WHERE s.salon_id = ${ctx.salonId}::uuid ${branchId ? Prisma.sql`AND s.branch_id = ${branchId}::uuid` : Prisma.empty}
         ORDER BY s.display_name`;
      return { from: q.from, to: q.to, branch_id: branchId, staff: rows.map((r) => ({ ...r, revenue: num(r.revenue), commission: num(r.commission), average_rating: r.average_rating === null ? null : Number(r.average_rating) })) };
    });
  }

  services(ctx: TenantContext, q: ReportRangeQuery) {
    const branchId = this.scope(ctx, q.branch_id);
    const { start, end } = this.range(q.from, q.to);
    return this.db.run(ctx.db, async (tx) => {
      const rows = await tx.$queryRaw<Row[]>`
        SELECT it.service_id::text AS service_id, max(it.description_ar) AS name, count(*)::int AS count,
               sum(it.quantity)::text AS quantity, sum(it.line_total)::text AS revenue, sum(it.discount_amount)::text AS discounts
          FROM invoice_items it JOIN invoices i ON i.id = it.invoice_id
         WHERE it.item_type = 'service' AND i.status IN ${SOLD} AND i.issued_at >= ${start} AND i.issued_at < ${end} ${this.branchCond('i', branchId)}
         GROUP BY it.service_id ORDER BY sum(it.line_total) DESC`;
      return { from: q.from, to: q.to, branch_id: branchId, services: rows.map((r) => ({ ...r, revenue: num(r.revenue), discounts: num(r.discounts), quantity: Number(r.quantity) })) };
    });
  }

  customers(ctx: TenantContext, q: ReportRangeQuery) {
    const branchId = this.scope(ctx, q.branch_id);
    const { start, end } = this.range(q.from, q.to);
    const b = this.branchCond('i', branchId);
    return this.db.run(ctx.db, async (tx: Tx) => {
      const [summary] = await tx.$queryRaw<Row[]>`
        WITH buyers AS (SELECT DISTINCT i.customer_id FROM invoices i
                         WHERE i.customer_id IS NOT NULL AND i.status IN ${SOLD} AND i.issued_at >= ${start} AND i.issued_at < ${end} ${b})
        SELECT (SELECT count(*) FROM customers c WHERE c.created_at >= ${start} AND c.created_at < ${end} AND c.deleted_at IS NULL)::int AS new_customers,
               (SELECT count(*) FROM buyers)::int AS active_customers,
               (SELECT count(*) FROM buyers x WHERE EXISTS (SELECT 1 FROM invoices i2 WHERE i2.customer_id = x.customer_id
                   AND i2.status IN ${SOLD} AND i2.issued_at < ${start}))::int AS returning_customers`;
      const top = await tx.$queryRaw<Row[]>`
        SELECT c.id::text AS customer_id, c.full_name, count(*)::int AS visits, sum(i.amount_paid - i.amount_refunded)::text AS spent
          FROM invoices i JOIN customers c ON c.id = i.customer_id
         WHERE i.status IN ${SOLD} AND i.issued_at >= ${start} AND i.issued_at < ${end} ${b}
         GROUP BY c.id, c.full_name ORDER BY sum(i.amount_paid - i.amount_refunded) DESC LIMIT 10`;
      return { from: q.from, to: q.to, branch_id: branchId, ...summary, top_customers: top.map((r) => ({ ...r, spent: num(r.spent) })) };
    });
  }
}
