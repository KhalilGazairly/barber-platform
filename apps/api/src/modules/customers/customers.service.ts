import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ERROR_CODES } from '@barber/shared-types';
import {
  CreateCustomerInput, CreateCustomerNoteInput, CustomerListQuery, Pagination, SetConsentsInput, UpdateCustomerInput,
} from '@barber/validation';
import { RequestMeta, TenantContext } from '../../common/auth-context';
import { AppError } from '../../common/errors/app-error';
import { Paginated } from '../../common/http/response.interceptor';
import { TenantDb, Tx } from '../../database/tenant-db.service';
import { AuditService } from '../audit/audit.service';

const PREF_FIELDS = ['preferred_staff_id', 'favorite_haircut', 'hair_notes', 'operational_push_enabled', 'operational_sms_enabled'] as const;

/** Current consent per type = latest ledger row (BR-N-2). */
export async function currentConsents(tx: Tx, salonId: string, customerId: string) {
  const rows = await tx.customer_consents.findMany({
    where: { salon_id: salonId, customer_id: customerId }, orderBy: { created_at: 'desc' },
  });
  const out: Record<string, boolean> = { marketing_push: false, marketing_sms: false, marketing_email: false };
  const seen = new Set<string>();
  for (const r of rows) if (!seen.has(r.consent_type)) { seen.add(r.consent_type); out[r.consent_type] = r.granted; }
  return out;
}

export async function recordConsents(tx: Tx, salonId: string, customerId: string, input: SetConsentsInput, source: string, userId?: string) {
  const current = await currentConsents(tx, salonId, customerId);
  const changes = Object.entries(input).filter(([k, v]) => v !== undefined && current[k] !== v);
  if (changes.length) {
    await tx.customer_consents.createMany({
      data: changes.map(([k, v]) => ({ salon_id: salonId, customer_id: customerId, consent_type: k as never, granted: !!v, source, recorded_by_user_id: userId ?? null })),
    });
  }
  return currentConsents(tx, salonId, customerId);
}

/** Visit & spend statistics computed from appointments and invoices (never cached client-side). */
export async function customerStats(tx: Tx, salonId: string, customerId: string) {
  const [visits, lastVisit, spend, noShows] = await Promise.all([
    tx.appointments.count({ where: { salon_id: salonId, customer_id: customerId, status: 'completed' } }),
    tx.appointments.findFirst({ where: { salon_id: salonId, customer_id: customerId, status: 'completed' }, orderBy: { starts_at: 'desc' }, select: { starts_at: true } }),
    tx.invoices.aggregate({
      where: { salon_id: salonId, customer_id: customerId, status: { in: ['paid', 'partially_paid', 'partially_refunded', 'refunded'] } },
      _sum: { amount_paid: true, amount_refunded: true },
    }),
    tx.appointments.count({ where: { salon_id: salonId, customer_id: customerId, status: 'no_show' } }),
  ]);
  const paid = spend._sum.amount_paid ?? new Prisma.Decimal(0);
  const refunded = spend._sum.amount_refunded ?? new Prisma.Decimal(0);
  return { visit_count: visits, no_show_count: noShows, last_visit_at: lastVisit?.starts_at ?? null, total_spent: paid.minus(refunded).toFixed(2) };
}

@Injectable()
export class CustomersService {
  constructor(private readonly db: TenantDb, private readonly audit: AuditService) {}

  list(ctx: TenantContext, q: CustomerListQuery) {
    return this.db.run(ctx.db, async (tx) => {
      const digits = q.search?.replace(/\D/g, '');
      const where: Prisma.customersWhereInput = {
        salon_id: ctx.salonId,
        deleted_at: null,
        ...(q.search
          ? { OR: [{ full_name: { contains: q.search, mode: 'insensitive' } }, ...(digits && digits.length >= 3 ? [{ phone_normalized: { contains: digits.replace(/^0/, '') } }] : [])] }
          : {}),
      };
      const orderBy: Prisma.customersOrderByWithRelationInput = q.sort === 'name' ? { full_name: q.order } : { created_at: q.order };
      const [total, items] = await Promise.all([
        tx.customers.count({ where }),
        tx.customers.findMany({ where, orderBy, skip: (q.page - 1) * q.page_size, take: q.page_size }),
      ]);
      return Paginated.of(items, total, q.page, q.page_size);
    });
  }

  async create(ctx: TenantContext, input: CreateCustomerInput, meta: RequestMeta) {
    return this.db.run(ctx.db, async (tx) => {
      const existing = await tx.customers.findFirst({ where: { salon_id: ctx.salonId, phone_normalized: input.phone } });
      if (existing) throw AppError.conflict(ERROR_CODES.CONFLICT, 'A customer with this phone already exists in this salon', { customer_id: existing.id });
      const c = await tx.customers.create({
        data: {
          salon_id: ctx.salonId, full_name: input.full_name, phone_normalized: input.phone, email: input.email ?? null,
          gender: input.gender, birth_date: input.birth_date ? new Date(input.birth_date) : null,
          preferred_language: input.preferred_language, source: 'business_app', created_by_user_id: ctx.userId,
        },
      });
      await tx.customer_preferences.create({
        data: { salon_id: ctx.salonId, customer_id: c.id, preferred_staff_id: input.preferred_staff_id ?? null, favorite_haircut: input.favorite_haircut ?? null },
      });
      if (input.marketing_consent !== undefined) {
        await recordConsents(tx, ctx.salonId, c.id, { marketing_push: input.marketing_consent, marketing_sms: input.marketing_consent }, 'business_app', ctx.userId);
      }
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: 'customer.created', entityType: 'customer', entityId: c.id, after: c, meta });
      return c;
    });
  }

  get(ctx: TenantContext, id: string) {
    return this.db.run(ctx.db, async (tx) => {
      const c = await tx.customers.findFirst({ where: { id, salon_id: ctx.salonId, deleted_at: null }, include: { customer_preferences: true } });
      if (!c) throw AppError.notFound('Customer');
      const { customer_preferences, ...rest } = c;
      return {
        ...rest,
        preferences: customer_preferences ?? null,
        consents: await currentConsents(tx, ctx.salonId, id),
        stats: await customerStats(tx, ctx.salonId, id),
        notes: ctx.has('customers.notes') || ctx.has('customers.read')
          ? await tx.customer_notes.findMany({ where: { customer_id: id, deleted_at: null }, orderBy: [{ is_pinned: 'desc' }, { created_at: 'desc' }], take: 50 })
          : [],
      };
    });
  }

  async update(ctx: TenantContext, id: string, input: UpdateCustomerInput, meta: RequestMeta) {
    await this.db.run(ctx.db, async (tx) => {
      const before = await tx.customers.findFirst({ where: { id, salon_id: ctx.salonId, deleted_at: null } });
      if (!before) throw AppError.notFound('Customer');
      const prefs: Record<string, unknown> = {};
      const core: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(input)) {
        if ((PREF_FIELDS as readonly string[]).includes(k)) prefs[k] = v;
        else if (k === 'phone') core.phone_normalized = v;
        else if (k === 'birth_date') core.birth_date = v ? new Date(v as string) : null;
        else core[k] = v;
      }
      const updated = await tx.customers.update({ where: { id }, data: core });
      if (Object.keys(prefs).length) {
        await tx.customer_preferences.upsert({
          where: { salon_id_customer_id: { salon_id: ctx.salonId, customer_id: id } },
          create: { salon_id: ctx.salonId, customer_id: id, ...prefs },
          update: prefs,
        });
      }
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: 'customer.updated', entityType: 'customer', entityId: id, before, after: { ...updated, ...prefs }, meta });
    });
    return this.get(ctx, id);
  }

  setConsents(ctx: TenantContext, id: string, input: SetConsentsInput) {
    return this.db.run(ctx.db, async (tx) => {
      await this.assertExists(tx, ctx, id);
      return recordConsents(tx, ctx.salonId, id, input, 'business_app', ctx.userId);
    });
  }

  addNote(ctx: TenantContext, id: string, input: CreateCustomerNoteInput) {
    return this.db.run(ctx.db, async (tx) => {
      await this.assertExists(tx, ctx, id);
      return tx.customer_notes.create({ data: { salon_id: ctx.salonId, customer_id: id, author_user_id: ctx.userId, body: input.body, is_pinned: input.is_pinned } });
    });
  }

  visits(ctx: TenantContext, id: string, p: Pagination) {
    return this.db.run(ctx.db, async (tx) => {
      await this.assertExists(tx, ctx, id);
      const where: Prisma.appointmentsWhereInput = { salon_id: ctx.salonId, customer_id: id, status: { in: ['completed', 'no_show', 'cancelled'] } };
      const [total, items] = await Promise.all([
        tx.appointments.count({ where }),
        tx.appointments.findMany({
          where, orderBy: { starts_at: 'desc' }, skip: (p.page - 1) * p.page_size, take: p.page_size,
          include: { appointment_items: { orderBy: { sequence: 'asc' } }, staff: { select: { id: true, display_name: true } } },
        }),
      ]);
      return Paginated.of(items.map(({ appointment_items, ...a }) => ({ ...a, items: appointment_items })), total, p.page, p.page_size);
    });
  }

  invoices(ctx: TenantContext, id: string, p: Pagination) {
    return this.db.run(ctx.db, async (tx) => {
      await this.assertExists(tx, ctx, id);
      const where: Prisma.invoicesWhereInput = { salon_id: ctx.salonId, customer_id: id, status: { not: 'draft' } };
      const [total, items] = await Promise.all([
        tx.invoices.count({ where }),
        tx.invoices.findMany({ where, orderBy: { issued_at: 'desc' }, skip: (p.page - 1) * p.page_size, take: p.page_size }),
      ]);
      return Paginated.of(items, total, p.page, p.page_size);
    });
  }

  loyalty(ctx: TenantContext, id: string) {
    return this.db.run(ctx.db, async (tx) => {
      await this.assertExists(tx, ctx, id);
      return loyaltySummary(tx, ctx.salonId, id);
    });
  }

  private async assertExists(tx: Tx, ctx: TenantContext, id: string) {
    const c = await tx.customers.findFirst({ where: { id, salon_id: ctx.salonId, deleted_at: null }, select: { id: true } });
    if (!c) throw AppError.notFound('Customer');
  }
}

export async function loyaltySummary(tx: Tx, salonId: string, customerId: string) {
  const [last, txns, redemptions, memberships] = await Promise.all([
    tx.loyalty_transactions.findFirst({ where: { salon_id: salonId, customer_id: customerId }, orderBy: { created_at: 'desc' } }),
    tx.loyalty_transactions.findMany({ where: { salon_id: salonId, customer_id: customerId }, orderBy: { created_at: 'desc' }, take: 50 }),
    tx.reward_redemptions.findMany({ where: { salon_id: salonId, customer_id: customerId }, orderBy: { created_at: 'desc' }, take: 20 }),
    tx.customer_memberships.findMany({ where: { salon_id: salonId, customer_id: customerId }, orderBy: { created_at: 'desc' } }),
  ]);
  return { balance: last?.balance_after ?? 0, transactions: txns, redemptions, memberships };
}
