import { Injectable } from '@nestjs/common';
import { Prisma, invoice_item_type, invoices } from '@prisma/client';
import { ERROR_CODES } from '@barber/shared-types';
import {
  AddInvoiceItemsInput, CreateInvoiceInput, InvoiceItemInput, InvoiceListQuery, PaymentInput, PaymentListQuery, RefundInput,
} from '@barber/validation';
import { RequestMeta, TenantContext } from '../../common/auth-context';
import { AppError } from '../../common/errors/app-error';
import { Paginated } from '../../common/http/response.interceptor';
import { TenantDb, Tx } from '../../database/tenant-db.service';
import { AuditService } from '../audit/audit.service';
import { assertBranchAccess } from '../branches/branches.service';
import { CommissionsService } from '../commissions/commissions.service';
import { LoyaltyService } from '../loyalty/loyalty.service';
import { MembershipsService } from '../loyalty/memberships.service';
import { D, ZERO, computeLine, invoiceTotals, minD } from './money';
import { InventoryService } from './inventory.service';

export const INVOICE_INCLUDE = {
  invoice_items: { orderBy: { created_at: 'asc' } },
  payments: { orderBy: { received_at: 'asc' } },
  refunds: { orderBy: { refunded_at: 'asc' } },
  customers: { select: { id: true, full_name: true, phone_normalized: true } },
  branches: { select: { id: true, name: true } },
} satisfies Prisma.invoicesInclude;
type FullInvoice = Prisma.invoicesGetPayload<{ include: typeof INVOICE_INCLUDE }>;

export function presentInvoice(i: FullInvoice) {
  const { invoice_items, customers, branches, ...rest } = i;
  return {
    ...rest, items: invoice_items, customer: customers, branch: branches,
    balance_due: D(rest.total).minus(rest.amount_paid).toFixed(2),
    refundable: D(rest.amount_paid).minus(rest.amount_refunded).toFixed(2),
  };
}

interface NewItem {
  item_type: invoice_item_type; service_id?: string | null; product_id?: string | null; membership_plan_id?: string | null;
  appointment_item_id?: string | null; staff_id?: string | null; description_ar: string; description_en?: string | null;
  quantity: Prisma.Decimal; unit_price: Prisma.Decimal; discount_amount: Prisma.Decimal;
}

const PAYABLE = ['issued', 'partially_paid'] as const;
const REFUNDABLE = ['partially_paid', 'paid', 'partially_refunded'] as const;

/**
 * Onsite POS (decision #2). Invoice life cycle (BR-P-1):
 *   draft → issued → partially_paid → paid → partially_refunded → refunded, and → voided while nothing is paid.
 * Every money mutation locks the invoice row (SELECT … FOR UPDATE) so concurrent
 * payments/refunds cannot overshoot; DB CHECKs are the final guard.
 */
@Injectable()
export class PosService {
  constructor(
    private readonly db: TenantDb,
    private readonly audit: AuditService,
    private readonly inventory: InventoryService,
    private readonly commissions: CommissionsService,
    private readonly loyalty: LoyaltyService,
    private readonly memberships: MembershipsService,
  ) {}

  /* ---------------------------------------------------------------- reads */

  private async load(tx: Tx, id: string) {
    const inv = await tx.invoices.findFirst({ where: { id }, include: INVOICE_INCLUDE });
    if (!inv) throw AppError.notFound('Invoice');
    return presentInvoice(inv);
  }

  private async lock(tx: Tx, ctx: TenantContext, id: string): Promise<invoices> {
    const found = await tx.invoices.findFirst({ where: { id, salon_id: ctx.salonId }, select: { id: true, branch_id: true } });
    if (!found) throw AppError.notFound('Invoice');
    assertBranchAccess(ctx, found.branch_id);
    await tx.$queryRaw`SELECT id::text FROM invoices WHERE id = ${id}::uuid FOR UPDATE`;
    return tx.invoices.findUniqueOrThrow({ where: { id } });
  }

  get(ctx: TenantContext, id: string) {
    return this.db.run(ctx.db, async (tx) => {
      const inv = await tx.invoices.findFirst({ where: { id, salon_id: ctx.salonId }, select: { branch_id: true } });
      if (!inv) throw AppError.notFound('Invoice');
      assertBranchAccess(ctx, inv.branch_id);
      return this.load(tx, id);
    });
  }

  list(ctx: TenantContext, q: InvoiceListQuery) {
    return this.db.run(ctx.db, async (tx) => {
      const where: Prisma.invoicesWhereInput = {
        salon_id: ctx.salonId,
        ...(ctx.branchId ? { branch_id: ctx.branchId } : q.branch_id ? { branch_id: q.branch_id } : {}),
        ...(q.customer_id ? { customer_id: q.customer_id } : {}),
        ...(q.status ? { status: q.status } : {}),
        ...(q.from || q.to ? { created_at: { ...(q.from ? { gte: new Date(q.from) } : {}), ...(q.to ? { lt: new Date(q.to) } : {}) } } : {}),
      };
      const [rows, total] = await Promise.all([
        tx.invoices.findMany({ where, include: INVOICE_INCLUDE, orderBy: { created_at: 'desc' }, skip: (q.page - 1) * q.page_size, take: q.page_size }),
        tx.invoices.count({ where }),
      ]);
      return Paginated.of(rows.map(presentInvoice), total, q.page, q.page_size);
    });
  }

  listPayments(ctx: TenantContext, q: PaymentListQuery) {
    return this.db.run(ctx.db, async (tx) => {
      const where: Prisma.paymentsWhereInput = {
        salon_id: ctx.salonId,
        ...(ctx.branchId ? { branch_id: ctx.branchId } : q.branch_id ? { branch_id: q.branch_id } : {}),
        ...(q.method ? { method: q.method } : {}),
        ...(q.from || q.to ? { received_at: { ...(q.from ? { gte: new Date(q.from) } : {}), ...(q.to ? { lt: new Date(q.to) } : {}) } } : {}),
      };
      const [rows, total, sums] = await Promise.all([
        tx.payments.findMany({ where, orderBy: { received_at: 'desc' }, skip: (q.page - 1) * q.page_size, take: q.page_size }),
        tx.payments.count({ where }),
        tx.payments.groupBy({ by: ['method'], where, _sum: { amount: true } }),
      ]);
      return Paginated.of(rows, total, q.page, q.page_size)
        .withSummary(Object.fromEntries(sums.map((s) => [s.method, (s._sum.amount ?? ZERO).toFixed(2)])));
    });
  }

  /* -------------------------------------------------------------- drafts */

  async create(ctx: TenantContext, input: CreateInvoiceInput, meta: RequestMeta) {
    assertBranchAccess(ctx, input.branch_id);
    return this.db.run(ctx.db, async (tx) => {
      // One live invoice per queue entry (also enforced by uq_invoice_queue_entry): a repeated checkout returns it.
      if (input.queue_entry_id) {
        const existing = await tx.invoices.findFirst({ where: { queue_entry_id: input.queue_entry_id, salon_id: ctx.salonId, status: { not: 'voided' } }, select: { id: true } });
        if (existing) return this.load(tx, existing.id);
      }
      const inv = await this.createDraft(tx, ctx, input);
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: 'invoice.create', entityType: 'invoice', entityId: inv.id, after: inv, meta });
      return inv;
    });
  }

  async createDraft(tx: Tx, ctx: TenantContext, input: CreateInvoiceInput) {
    const branch = await tx.branches.findFirst({ where: { id: input.branch_id, salon_id: ctx.salonId, is_active: true } });
    if (!branch) throw AppError.unprocessable(ERROR_CODES.NOT_FOUND, 'Branch not found or inactive');
    if (input.appointment_id && input.queue_entry_id) throw AppError.badRequest('Provide either appointment_id or queue_entry_id');
    let customerId = input.customer_id ?? null;
    const items: NewItem[] = [];

    if (input.appointment_id) {
      const a = await tx.appointments.findFirst({ where: { id: input.appointment_id, salon_id: ctx.salonId }, include: { appointment_items: { orderBy: { sequence: 'asc' } } } });
      if (!a) throw AppError.notFound('Appointment');
      if (a.branch_id !== branch.id) throw AppError.badRequest('The appointment belongs to another branch');
      if (!['checked_in', 'in_progress', 'completed'].includes(a.status)) {
        throw AppError.unprocessable(ERROR_CODES.INVALID_STATUS_TRANSITION, `Cannot check out an appointment that is ${a.status}`);
      }
      if (customerId && customerId !== a.customer_id) throw AppError.badRequest('customer_id does not match the appointment');
      customerId = a.customer_id;
      for (const it of a.appointment_items) {
        items.push({
          item_type: 'service', service_id: it.service_id, appointment_item_id: it.id, staff_id: a.staff_id,
          description_ar: it.service_name_ar_snapshot, description_en: it.service_name_en_snapshot,
          quantity: D(1), unit_price: D(it.price_snapshot), discount_amount: ZERO,
        });
      }
    }
    if (input.queue_entry_id) {
      const e = await tx.queue_entries.findFirst({ where: { id: input.queue_entry_id, salon_id: ctx.salonId } });
      if (!e) throw AppError.notFound('Queue entry');
      if (e.branch_id !== branch.id) throw AppError.badRequest('The queue entry belongs to another branch');
      if (!['serving', 'completed'].includes(e.status)) throw AppError.unprocessable(ERROR_CODES.INVALID_STATUS_TRANSITION, `Cannot check out a queue entry that is ${e.status}`);
      if (customerId && customerId !== e.customer_id) throw AppError.badRequest('customer_id does not match the queue entry');
      customerId = e.customer_id;
      for (const s of e.services_snapshot as unknown as { service_id: string; name_ar: string; name_en: string | null; price: string }[]) {
        items.push({
          item_type: 'service', service_id: s.service_id, staff_id: e.assigned_staff_id, description_ar: s.name_ar, description_en: s.name_en,
          quantity: D(1), unit_price: D(s.price), discount_amount: ZERO,
        });
      }
    }
    if (customerId) {
      const c = await tx.customers.findFirst({ where: { id: customerId, salon_id: ctx.salonId, deleted_at: null } });
      if (!c) throw AppError.notFound('Customer');
    }
    for (const i of input.items) items.push(await this.resolveItem(tx, ctx, branch.id, i));
    if (items.some((i) => i.item_type === 'membership') && !customerId) throw AppError.badRequest('Selling a membership requires a customer');

    const settings = await tx.salon_settings.findUniqueOrThrow({ where: { salon_id: ctx.salonId } });
    const invoice = await tx.invoices.create({
      data: {
        salon_id: ctx.salonId, branch_id: branch.id, customer_id: customerId, appointment_id: input.appointment_id ?? null,
        queue_entry_id: input.queue_entry_id ?? null, status: 'draft', notes: input.notes ?? null,
        tax_rate_snapshot: settings.tax_enabled ? settings.tax_rate : D(0), prices_include_tax: settings.prices_include_tax,
        created_by_user_id: ctx.userId,
      },
    });
    await this.insertItems(tx, invoice, items);
    return this.load(tx, invoice.id);
  }

  private async resolveItem(tx: Tx, ctx: TenantContext, branchId: string, i: InvoiceItemInput): Promise<NewItem> {
    if (i.staff_id) {
      const st = await tx.staff.findFirst({ where: { id: i.staff_id, salon_id: ctx.salonId } });
      if (!st || st.branch_id !== branchId) throw AppError.unprocessable(ERROR_CODES.NOT_FOUND, 'Staff member not found in this branch');
    }
    const base = { quantity: D(i.quantity), discount_amount: D(i.discount_amount), staff_id: i.staff_id ?? null };
    switch (i.item_type) {
      case 'service': {
        const s = await tx.services.findFirst({ where: { id: i.service_id!, salon_id: ctx.salonId, is_active: true }, include: { branch_services: { where: { branch_id: branchId } } } });
        if (!s || s.branch_services[0]?.is_available === false) throw AppError.unprocessable(ERROR_CODES.SERVICE_NOT_PROVIDED, 'Service is not available in this branch');
        return { ...base, item_type: 'service', service_id: s.id, description_ar: s.name_ar, description_en: s.name_en, unit_price: D(i.unit_price ?? s.branch_services[0]?.price ?? s.default_price) };
      }
      case 'product': {
        const p = await tx.products.findFirst({ where: { id: i.product_id!, salon_id: ctx.salonId, is_active: true } });
        if (!p) throw AppError.notFound('Product');
        return { ...base, item_type: 'product', product_id: p.id, description_ar: p.name_ar, description_en: p.name_en, unit_price: D(i.unit_price ?? p.price) };
      }
      case 'membership': {
        const p = await tx.membership_plans.findFirst({ where: { id: i.membership_plan_id!, salon_id: ctx.salonId, is_active: true } });
        if (!p) throw AppError.notFound('Membership plan');
        return { ...base, item_type: 'membership', membership_plan_id: p.id, description_ar: p.name_ar, description_en: p.name_en, unit_price: D(i.unit_price ?? p.price) };
      }
      default:
        return { ...base, item_type: 'custom', description_ar: i.description!, unit_price: D(i.unit_price!) };
    }
  }

  private async insertItems(tx: Tx, invoice: invoices, items: NewItem[]) {
    const tax = { enabled: D(invoice.tax_rate_snapshot).greaterThan(0), rate: invoice.tax_rate_snapshot, inclusive: invoice.prices_include_tax };
    for (const it of items) {
      let amounts;
      try { amounts = computeLine(it, tax); } catch { throw AppError.badRequest('Discount exceeds the line amount'); }
      await tx.invoice_items.create({ data: { salon_id: invoice.salon_id, invoice_id: invoice.id, ...it, ...amounts } });
    }
    await this.recalcTotals(tx, invoice.id);
  }

  private async recalcTotals(tx: Tx, invoiceId: string) {
    const items = await tx.invoice_items.findMany({ where: { invoice_id: invoiceId } });
    const t = invoiceTotals(items.map((i) => ({ line_subtotal: D(i.line_subtotal), discount_amount: D(i.discount_amount), tax_amount: D(i.tax_amount), line_total: D(i.line_total) })));
    await tx.invoices.update({ where: { id: invoiceId }, data: t });
  }

  private assertDraft(inv: invoices) {
    if (inv.status !== 'draft') throw AppError.unprocessable(ERROR_CODES.INVOICE_NOT_EDITABLE, 'Only draft invoices can be edited');
  }

  addItems(ctx: TenantContext, id: string, input: AddInvoiceItemsInput, meta: RequestMeta) {
    return this.db.run(ctx.db, async (tx) => {
      const inv = await this.lock(tx, ctx, id);
      this.assertDraft(inv);
      const items: NewItem[] = [];
      for (const i of input.items) items.push(await this.resolveItem(tx, ctx, inv.branch_id, i));
      if (items.some((i) => i.item_type === 'membership') && !inv.customer_id) throw AppError.badRequest('Selling a membership requires a customer');
      await this.insertItems(tx, inv, items);
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: 'invoice.add_items', entityType: 'invoice', entityId: id, after: input, meta });
      return this.load(tx, id);
    });
  }

  removeItem(ctx: TenantContext, id: string, itemId: string, meta: RequestMeta) {
    return this.db.run(ctx.db, async (tx) => {
      const inv = await this.lock(tx, ctx, id);
      this.assertDraft(inv);
      const item = await tx.invoice_items.findFirst({ where: { id: itemId, invoice_id: id } });
      if (!item) throw AppError.notFound('Invoice item');
      if (item.reward_redemption_id) {
        await tx.reward_redemptions.update({ where: { id: item.reward_redemption_id }, data: { status: 'issued', invoice_id: null, applied_at: null } });
      }
      await tx.invoice_items.delete({ where: { id: itemId } });
      await this.recalcTotals(tx, id);
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: 'invoice.remove_item', entityType: 'invoice', entityId: id, before: item, meta });
      return this.load(tx, id);
    });
  }

  /** Applies an issued reward code to a draft invoice of the same customer (BR-L-5). */
  applyReward(ctx: TenantContext, id: string, code: string, meta: RequestMeta) {
    return this.db.run(ctx.db, async (tx) => {
      const inv = await this.lock(tx, ctx, id);
      this.assertDraft(inv);
      const r = await tx.reward_redemptions.findFirst({ where: { salon_id: ctx.salonId, code: code.toUpperCase() } });
      if (!r || r.status !== 'issued' || r.expires_at <= new Date()) throw AppError.unprocessable(ERROR_CODES.NOT_FOUND, 'Reward code is invalid, used or expired');
      if (!inv.customer_id || r.customer_id !== inv.customer_id) throw AppError.unprocessable(ERROR_CODES.FORBIDDEN, 'The reward belongs to another customer');
      const snap = r.reward_snapshot as { reward_type: string; service_id: string | null; discount_value: string | null };
      const items = await tx.invoice_items.findMany({ where: { invoice_id: id, reward_redemption_id: null }, orderBy: { line_subtotal: 'desc' } });
      const target = snap.reward_type === 'free_service' ? items.find((i) => i.service_id === snap.service_id) : items[0];
      if (!target) throw AppError.unprocessable(ERROR_CODES.VALIDATION_FAILED, snap.reward_type === 'free_service' ? 'Add the rewarded service to the invoice first' : 'The invoice has no items');
      const room = D(target.line_subtotal).minus(target.discount_amount);
      const extra = snap.reward_type === 'free_service'
        ? minD(room, D(target.unit_price))
        : snap.reward_type === 'discount_amount'
          ? minD(room, D(snap.discount_value!))
          : minD(room, D(target.line_subtotal).times(snap.discount_value!).dividedBy(100).toDecimalPlaces(2));
      const tax = { enabled: D(inv.tax_rate_snapshot).greaterThan(0), rate: inv.tax_rate_snapshot, inclusive: inv.prices_include_tax };
      const amounts = computeLine({ quantity: target.quantity, unit_price: target.unit_price, discount_amount: D(target.discount_amount).plus(extra) }, tax);
      await tx.invoice_items.update({ where: { id: target.id }, data: { ...amounts, reward_redemption_id: r.id } });
      await tx.reward_redemptions.update({ where: { id: r.id }, data: { status: 'applied', invoice_id: id, applied_at: new Date() } });
      await this.recalcTotals(tx, id);
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: 'invoice.apply_reward', entityType: 'invoice', entityId: id, after: { code: r.code, discount: extra.toFixed(2) }, meta });
      return this.load(tx, id);
    });
  }

  /* ---------------------------------------------------------------- issue */

  private async nextNumber(tx: Tx, salonId: string): Promise<string> {
    // the row lock on invoice_sequences makes numbering gapless per salon
    const rows = await tx.$queryRaw<{ n: bigint }[]>`
      UPDATE invoice_sequences SET last_number = last_number + 1 WHERE salon_id = ${salonId}::uuid RETURNING last_number AS n`;
    if (!rows.length) throw new Error('invoice sequence missing');
    return `INV-${String(rows[0].n).padStart(6, '0')}`;
  }

  issue(ctx: TenantContext, id: string, meta: RequestMeta) {
    return this.db.run(ctx.db, async (tx) => {
      const out = await this.issueLocked(tx, ctx, id);
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: 'invoice.issue', entityType: 'invoice', entityId: id, after: { invoice_number: out.invoice_number, total: out.total }, meta });
      return out;
    });
  }

  async issueLocked(tx: Tx, ctx: TenantContext, id: string) {
    const inv = await this.lock(tx, ctx, id);
    this.assertDraft(inv);
    const items = await tx.invoice_items.findMany({ where: { invoice_id: id } });
    if (!items.length) throw AppError.unprocessable(ERROR_CODES.VALIDATION_FAILED, 'Cannot issue an empty invoice');
    for (const it of items.filter((i) => i.item_type === 'product')) {
      await this.inventory.move(tx, {
        salonId: ctx.salonId, branchId: inv.branch_id, productId: it.product_id!, change: D(it.quantity).negated(), type: 'sale',
        invoiceItemId: it.id, userId: ctx.userId,
      });
    }
    const number = await this.nextNumber(tx, ctx.salonId);
    const free = D(inv.total).isZero();
    const updated = await tx.invoices.update({
      where: { id },
      data: { status: free ? 'paid' : 'issued', invoice_number: number, issued_at: new Date(), issued_by_user_id: ctx.userId, ...(free ? { paid_at: new Date() } : {}) },
    });
    if (free) await this.onPaid(tx, updated);
    return this.load(tx, id);
  }

  /* -------------------------------------------------------------- payments */

  /** Split and partial payments are separate rows (BR-P-4); idempotency keys make retries safe (BR-P-8). */
  pay(ctx: TenantContext, id: string, input: PaymentInput, meta: RequestMeta) {
    return this.db.run(ctx.db, async (tx) => {
      const inv = await this.lock(tx, ctx, id);
      if (input.idempotency_key) {
        const prior = await tx.payments.findFirst({ where: { salon_id: ctx.salonId, idempotency_key: input.idempotency_key } });
        if (prior) {
          if (prior.invoice_id !== id || !D(prior.amount).equals(input.amount) || prior.method !== input.method) {
            throw AppError.conflict(ERROR_CODES.IDEMPOTENCY_CONFLICT, 'Idempotency key reused with different parameters');
          }
          return { payment: prior, invoice: await this.load(tx, id), replayed: true };
        }
      }
      if (!(PAYABLE as readonly string[]).includes(inv.status)) {
        throw AppError.unprocessable(ERROR_CODES.INVALID_STATUS_TRANSITION, inv.status === 'draft' ? 'Issue the invoice before taking payment' : `Invoice is ${inv.status}`);
      }
      const balance = D(inv.total).minus(inv.amount_paid);
      const amount = D(input.amount);
      if (amount.greaterThan(balance)) {
        throw AppError.unprocessable(ERROR_CODES.PAYMENT_EXCEEDS_BALANCE, 'Payment exceeds the balance due', { balance_due: balance.toFixed(2) });
      }
      const payment = await tx.payments.create({
        data: {
          salon_id: ctx.salonId, branch_id: inv.branch_id, invoice_id: id, method: input.method, amount,
          reference: input.reference ?? null, idempotency_key: input.idempotency_key ?? null, received_by_user_id: ctx.userId,
        },
      });
      const paid = D(inv.amount_paid).plus(amount);
      const full = paid.equals(inv.total);
      const updated = await tx.invoices.update({
        where: { id },
        data: { amount_paid: paid, status: full ? 'paid' : 'partially_paid', ...(full ? { paid_at: new Date() } : {}) },
      });
      if (full) await this.onPaid(tx, updated);
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: 'invoice.payment', entityType: 'payment', entityId: payment.id, after: payment, meta });
      return { payment, invoice: await this.load(tx, id), replayed: false };
    });
  }

  /** Commission (D11), loyalty and memberships accrue when an invoice becomes fully paid. */
  private async onPaid(tx: Tx, inv: invoices) {
    await this.commissions.generateForInvoice(tx, inv);
    await this.loyalty.earnForInvoice(tx, inv);
    await this.memberships.activateForInvoice(tx, inv);
  }

  /* --------------------------------------------------------------- refunds */

  refund(ctx: TenantContext, id: string, input: RefundInput, meta: RequestMeta) {
    return this.db.run(ctx.db, async (tx) => {
      const inv = await this.lock(tx, ctx, id);
      if (input.idempotency_key) {
        const prior = await tx.refunds.findFirst({ where: { salon_id: ctx.salonId, idempotency_key: input.idempotency_key } });
        if (prior) {
          if (prior.invoice_id !== id || !D(prior.amount).equals(input.amount)) throw AppError.conflict(ERROR_CODES.IDEMPOTENCY_CONFLICT, 'Idempotency key reused with different parameters');
          return { refund: prior, invoice: await this.load(tx, id), replayed: true };
        }
      }
      if (!(REFUNDABLE as readonly string[]).includes(inv.status)) throw AppError.unprocessable(ERROR_CODES.INVALID_STATUS_TRANSITION, `Cannot refund an invoice that is ${inv.status}`);
      const refundable = D(inv.amount_paid).minus(inv.amount_refunded);
      const amount = D(input.amount);
      if (amount.greaterThan(refundable)) {
        throw AppError.unprocessable(ERROR_CODES.REFUND_EXCEEDS_BALANCE, 'Refund exceeds the refundable balance', { refundable: refundable.toFixed(2) });
      }
      if (input.payment_id) {
        const p = await tx.payments.findFirst({ where: { id: input.payment_id, invoice_id: id } });
        if (!p) throw AppError.notFound('Payment');
        const prior = await tx.refunds.aggregate({ where: { payment_id: p.id }, _sum: { amount: true } });
        if (amount.greaterThan(D(p.amount).minus(prior._sum.amount ?? ZERO))) throw AppError.unprocessable(ERROR_CODES.REFUND_EXCEEDS_BALANCE, 'Refund exceeds the amount of that payment');
      }
      const refund = await tx.refunds.create({
        data: {
          salon_id: ctx.salonId, branch_id: inv.branch_id, invoice_id: id, payment_id: input.payment_id ?? null, method: input.method,
          amount, reason: input.reason, idempotency_key: input.idempotency_key ?? null, refunded_by_user_id: ctx.userId,
        },
      });
      const refunded = D(inv.amount_refunded).plus(amount);
      const wasPaid = inv.status === 'paid' || inv.status === 'partially_refunded';
      const updated = await tx.invoices.update({
        where: { id },
        data: { amount_refunded: refunded, status: wasPaid ? (refunded.equals(inv.amount_paid) ? 'refunded' : 'partially_refunded') : inv.status },
      });
      if (wasPaid) {
        await this.commissions.reverseForRefund(tx, updated, refund);
        await this.loyalty.reverseForRefund(tx, updated, refund);
      }
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: 'invoice.refund', entityType: 'refund', entityId: refund.id, after: refund, meta });
      return { refund, invoice: await this.load(tx, id), replayed: false };
    });
  }

  /* ------------------------------------------------------------------ void */

  /**
   * Void (BR-P-1): allowed while no money remains collected. Every invoice that
   * leaves draft carries a number, so a voided draft is numbered too (gapless audit trail).
   */
  void(ctx: TenantContext, id: string, reason: string, meta: RequestMeta) {
    return this.db.run(ctx.db, async (tx) => {
      const inv = await this.lock(tx, ctx, id);
      if (!['draft', 'issued', 'partially_paid'].includes(inv.status)) throw AppError.unprocessable(ERROR_CODES.INVALID_STATUS_TRANSITION, `Cannot void an invoice that is ${inv.status}; refund it instead`);
      if (!D(inv.amount_paid).minus(inv.amount_refunded).isZero()) {
        throw AppError.unprocessable(ERROR_CODES.INVALID_STATUS_TRANSITION, 'Refund collected payments before voiding');
      }
      if (inv.status !== 'draft') {
        const products = await tx.invoice_items.findMany({ where: { invoice_id: id, item_type: 'product' } });
        for (const it of products) {
          await this.inventory.move(tx, {
            salonId: ctx.salonId, branchId: inv.branch_id, productId: it.product_id!, change: D(it.quantity), type: 'return',
            invoiceItemId: it.id, userId: ctx.userId, reason: `void ${inv.invoice_number}`,
          });
        }
      }
      await tx.reward_redemptions.updateMany({ where: { invoice_id: id, status: 'applied' }, data: { status: 'issued', invoice_id: null, applied_at: null } });
      const updated = await tx.invoices.update({
        where: { id },
        data: {
          status: 'voided', voided_at: new Date(), void_reason: reason, voided_by_user_id: ctx.userId,
          invoice_number: inv.invoice_number ?? (await this.nextNumber(tx, ctx.salonId)),
        },
      });
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: 'invoice.void', entityType: 'invoice', entityId: id, before: inv, after: updated, meta });
      return this.load(tx, id);
    });
  }

  /** Checkout of an appointment = draft invoice generated from its snapshots. */
  checkoutAppointment(ctx: TenantContext, appointmentId: string, meta: RequestMeta) {
    return this.db.run(ctx.db, async (tx) => {
      const a = await tx.appointments.findFirst({ where: { id: appointmentId, salon_id: ctx.salonId }, select: { branch_id: true } });
      if (!a) throw AppError.notFound('Appointment');
      assertBranchAccess(ctx, a.branch_id);
      const existing = await tx.invoices.findFirst({ where: { appointment_id: appointmentId, status: { not: 'voided' } }, select: { id: true } });
      if (existing) return this.load(tx, existing.id);
      const inv = await this.createDraft(tx, ctx, { branch_id: a.branch_id, appointment_id: appointmentId, items: [] });
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: 'invoice.create', entityType: 'invoice', entityId: inv.id, after: inv, meta });
      return inv;
    });
  }

  /* -------------------------------------------------------- membership sale */

  /** Sells a membership: creates and issues an invoice; the membership activates when it is paid. */
  sellMembership(ctx: TenantContext, customerId: string, input: { plan_id: string; branch_id: string }, meta: RequestMeta) {
    assertBranchAccess(ctx, input.branch_id);
    return this.db.run(ctx.db, async (tx) => {
      const draft = await this.createDraft(tx, ctx, {
        branch_id: input.branch_id, customer_id: customerId,
        items: [{ item_type: 'membership', membership_plan_id: input.plan_id, quantity: 1, discount_amount: '0' }],
      });
      const issued = await this.issueLocked(tx, ctx, draft.id);
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: 'membership.sell', entityType: 'invoice', entityId: issued.id, after: { plan_id: input.plan_id, customer_id: customerId }, meta });
      return issued;
    });
  }
}
