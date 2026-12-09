import { Injectable } from '@nestjs/common';
import { Prisma, invoices, loyalty_txn_type, refunds } from '@prisma/client';
import { ERROR_CODES } from '@barber/shared-types';
import { CreateRewardInput, LoyaltyAdjustInput, LoyaltyProgramInput, RedeemInput } from '@barber/validation';
import { CustomerContext, RequestMeta, TenantContext } from '../../common/auth-context';
import { AppError } from '../../common/errors/app-error';
import { randomToken } from '../../common/utils/crypto';
import { TenantDb, Tx, advisoryXactLock } from '../../database/tenant-db.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { D } from '../pos/money';

/** Balance is the ledger sum: rows written in one transaction share created_at, so "last row" is not reliable. */
export async function loyaltyBalance(tx: Tx, salonId: string, customerId: string): Promise<number> {
  const agg = await tx.loyalty_transactions.aggregate({ where: { salon_id: salonId, customer_id: customerId }, _sum: { points: true } });
  return agg._sum.points ?? 0;
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function rewardCode(): string {
  const bytes = Buffer.from(randomToken(16), 'base64url');
  return Array.from(bytes.subarray(0, 8), (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
}

interface PostEntry {
  salonId: string; customerId: string; programId: string; type: loyalty_txn_type; points: number; sourceKey: string;
  invoiceId?: string | null; refundId?: string | null; redemptionId?: string | null; reason?: string | null;
  userId?: string | null; expiresAt?: Date | null;
}

/**
 * Immutable points ledger (BR-L-1..5). Every posting takes a per-customer advisory
 * lock, recomputes the balance and relies on UNIQUE(source_key) for idempotency.
 */
@Injectable()
export class LoyaltyService {
  constructor(private readonly db: TenantDb, private readonly audit: AuditService, private readonly notifications: NotificationsService) {}

  private async post(tx: Tx, e: PostEntry): Promise<{ id: string; balance_after: number } | null> {
    await advisoryXactLock(tx, 'loyalty', e.customerId);
    const existing = await tx.loyalty_transactions.findFirst({ where: { salon_id: e.salonId, source_key: e.sourceKey }, select: { id: true, balance_after: true } });
    if (existing) return null;
    const balance = await loyaltyBalance(tx, e.salonId, e.customerId);
    const after = balance + e.points;
    if (after < 0 && e.type !== 'reverse') throw AppError.unprocessable(ERROR_CODES.INSUFFICIENT_POINTS, 'Not enough loyalty points', { balance });
    return tx.loyalty_transactions.create({
      data: {
        salon_id: e.salonId, customer_id: e.customerId, program_id: e.programId, type: e.type, points: e.points,
        balance_after: after, source_key: e.sourceKey, invoice_id: e.invoiceId ?? null, refund_id: e.refundId ?? null,
        redemption_id: e.redemptionId ?? null, reason: e.reason ?? null, created_by_user_id: e.userId ?? null, expires_at: e.expiresAt ?? null,
      },
      select: { id: true, balance_after: true },
    });
  }

  /* --------------------------------------------------------------- program */

  program(ctx: TenantContext) {
    return this.db.run(ctx.db, (tx) => tx.loyalty_programs.findUnique({ where: { salon_id: ctx.salonId } }));
  }

  updateProgram(ctx: TenantContext, input: LoyaltyProgramInput, meta: RequestMeta) {
    return this.db.run(ctx.db, async (tx) => {
      if (input.earn_type === 'stamps' && !input.stamps_required) throw AppError.badRequest('stamps_required is required for stamp cards');
      const before = await tx.loyalty_programs.findUnique({ where: { salon_id: ctx.salonId } });
      const data = {
        is_active: input.is_active, earn_type: input.earn_type, points_per_visit: input.points_per_visit,
        points_per_amount_unit: input.points_per_amount_unit, amount_unit: D(input.amount_unit),
        stamps_required: input.stamps_required ?? null, min_invoice_amount: D(input.min_invoice_amount), points_expiry_days: input.points_expiry_days ?? null,
      };
      const program = before
        ? await tx.loyalty_programs.update({ where: { salon_id: ctx.salonId }, data })
        : await tx.loyalty_programs.create({ data: { salon_id: ctx.salonId, ...data } });
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: 'loyalty_program.update', entityType: 'loyalty_program', entityId: program.id, before, after: program, meta });
      return program;
    });
  }

  /* --------------------------------------------------------------- rewards */

  rewards(ctx: { salonId: string; db: TenantContext['db'] }, activeOnly = false) {
    return this.db.run(ctx.db, (tx) =>
      tx.rewards.findMany({ where: { salon_id: ctx.salonId, ...(activeOnly ? { is_active: true } : {}) }, orderBy: { points_cost: 'asc' } }),
    );
  }

  createReward(ctx: TenantContext, input: CreateRewardInput, meta: RequestMeta) {
    return this.db.run(ctx.db, async (tx) => {
      if (input.service_id && !(await tx.services.findFirst({ where: { id: input.service_id, salon_id: ctx.salonId } }))) throw AppError.notFound('Service');
      const reward = await tx.rewards.create({
        data: {
          salon_id: ctx.salonId, name_ar: input.name_ar, name_en: input.name_en ?? null, description: input.description ?? null,
          reward_type: input.reward_type, points_cost: input.points_cost, service_id: input.service_id ?? null,
          discount_value: input.discount_value !== undefined ? D(input.discount_value) : null, valid_days: input.valid_days,
        },
      });
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: 'reward.create', entityType: 'reward', entityId: reward.id, after: reward, meta });
      return reward;
    });
  }

  setRewardActive(ctx: TenantContext, id: string, isActive: boolean) {
    return this.db.run(ctx.db, async (tx) => {
      const r = await tx.rewards.findFirst({ where: { id, salon_id: ctx.salonId } });
      if (!r) throw AppError.notFound('Reward');
      return tx.rewards.update({ where: { id }, data: { is_active: isActive } });
    });
  }

  /* ------------------------------------------------------------ redemption */

  async redeemByStaff(ctx: TenantContext, input: RedeemInput, meta: RequestMeta) {
    return this.db.run(ctx.db, async (tx) => {
      const r = await this.redeem(tx, ctx.salonId, input.customer_id, input.reward_id, input.idempotency_key, ctx.userId);
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: 'loyalty.redeem', entityType: 'reward_redemption', entityId: r.id, after: r, meta });
      return r;
    });
  }

  redeemByCustomer(ctx: CustomerContext, rewardId: string, idempotencyKey?: string) {
    return this.db.run(ctx.db, (tx) => this.redeem(tx, ctx.salonId, ctx.customerId, rewardId, idempotencyKey, null));
  }

  private async redeem(tx: Tx, salonId: string, customerId: string, rewardId: string, idempotencyKey: string | undefined, userId: string | null) {
    if (idempotencyKey) {
      const prior = await tx.reward_redemptions.findFirst({ where: { salon_id: salonId, idempotency_key: idempotencyKey } });
      if (prior) {
        if (prior.customer_id !== customerId || prior.reward_id !== rewardId) throw AppError.conflict(ERROR_CODES.IDEMPOTENCY_CONFLICT, 'Idempotency key reused with different parameters');
        return prior;
      }
    }
    const program = await tx.loyalty_programs.findUnique({ where: { salon_id: salonId } });
    if (!program?.is_active) throw AppError.unprocessable(ERROR_CODES.VALIDATION_FAILED, 'The loyalty program is not active');
    const customer = await tx.customers.findFirst({ where: { id: customerId, salon_id: salonId, deleted_at: null } });
    if (!customer) throw AppError.notFound('Customer');
    const reward = await tx.rewards.findFirst({ where: { id: rewardId, salon_id: salonId, is_active: true } });
    if (!reward) throw AppError.notFound('Reward');
    const redemption = await tx.reward_redemptions.create({
      data: {
        salon_id: salonId, customer_id: customerId, reward_id: reward.id, code: rewardCode(), points_spent: reward.points_cost,
        reward_snapshot: JSON.parse(JSON.stringify(reward)) as Prisma.InputJsonValue, status: 'issued',
        idempotency_key: idempotencyKey ?? null, expires_at: new Date(Date.now() + reward.valid_days * 86_400_000), created_by_user_id: userId,
      },
    });
    // throws INSUFFICIENT_POINTS (and rolls back the redemption) when the balance is too low
    await this.post(tx, {
      salonId, customerId, programId: program.id, type: 'redeem', points: -reward.points_cost,
      sourceKey: `redeem:${redemption.id}`, redemptionId: redemption.id, userId,
    });
    return redemption;
  }

  adjust(ctx: TenantContext, input: LoyaltyAdjustInput, meta: RequestMeta) {
    return this.db.run(ctx.db, async (tx) => {
      const program = await tx.loyalty_programs.findUnique({ where: { salon_id: ctx.salonId } });
      if (!program) throw AppError.notFound('Loyalty program');
      const customer = await tx.customers.findFirst({ where: { id: input.customer_id, salon_id: ctx.salonId } });
      if (!customer) throw AppError.notFound('Customer');
      const entry = await this.post(tx, {
        salonId: ctx.salonId, customerId: customer.id, programId: program.id, type: 'adjust', points: input.points,
        sourceKey: `adjust:${randomToken(12)}`, reason: input.reason, userId: ctx.userId,
      });
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: 'loyalty.adjust', entityType: 'customer', entityId: customer.id, after: { points: input.points, reason: input.reason }, meta });
      return entry;
    });
  }

  /* -------------------------------------------------------- invoice hooks */

  /** Earn points when an invoice becomes paid (BR-L-4). Idempotent via source_key. */
  async earnForInvoice(tx: Tx, invoice: invoices): Promise<void> {
    if (!invoice.customer_id) return;
    const program = await tx.loyalty_programs.findUnique({ where: { salon_id: invoice.salon_id } });
    if (!program?.is_active) return;
    const total = D(invoice.total);
    if (total.lessThan(program.min_invoice_amount)) return;
    let points = 0;
    if (program.earn_type === 'per_visit') points = program.points_per_visit;
    else if (program.earn_type === 'stamps') points = 1;
    else points = total.dividedToIntegerBy(program.amount_unit).toNumber() * program.points_per_amount_unit;
    if (points <= 0) return;
    const entry = await this.post(tx, {
      salonId: invoice.salon_id, customerId: invoice.customer_id, programId: program.id, type: 'earn', points,
      sourceKey: `earn:invoice:${invoice.id}`, invoiceId: invoice.id,
      expiresAt: program.points_expiry_days ? new Date(Date.now() + program.points_expiry_days * 86_400_000) : null,
    });
    if (entry) {
      const salon = await tx.salons.findUniqueOrThrow({ where: { id: invoice.salon_id }, select: { name: true } });
      await this.notifications.enqueue(tx, {
        salonId: invoice.salon_id, customerId: invoice.customer_id, type: 'loyalty_points',
        vars: { salon_name: salon.name, points, balance: entry.balance_after }, dedupeKey: `loyalty-earn:${invoice.id}`,
      });
    }
  }

  /** Proportional reversal of earned points on refund; the final refund reverses the remainder. */
  async reverseForRefund(tx: Tx, invoice: invoices, refund: refunds): Promise<void> {
    if (!invoice.customer_id) return;
    const earned = await tx.loyalty_transactions.findFirst({ where: { salon_id: invoice.salon_id, source_key: `earn:invoice:${invoice.id}` } });
    if (!earned) return;
    const prior = await tx.loyalty_transactions.aggregate({ where: { salon_id: invoice.salon_id, invoice_id: invoice.id, type: 'reverse' }, _sum: { points: true } });
    const remaining = earned.points + (prior._sum.points ?? 0);
    if (remaining <= 0) return;
    const full = D(invoice.amount_refunded).equals(invoice.amount_paid);
    let pts = full ? remaining : Math.floor(D(earned.points).times(refund.amount).dividedBy(invoice.total).toNumber());
    pts = Math.min(pts, remaining);
    if (pts <= 0) return;
    await this.post(tx, {
      salonId: invoice.salon_id, customerId: invoice.customer_id, programId: earned.program_id, type: 'reverse', points: -pts,
      sourceKey: `reverse:refund:${refund.id}`, invoiceId: invoice.id, refundId: refund.id,
    });
  }

  /** Customer-app view. */
  customerRewards(ctx: CustomerContext) {
    return this.db.run(ctx.db, async (tx) => {
      const [program, rewards, balance, redemptions] = await Promise.all([
        tx.loyalty_programs.findUnique({ where: { salon_id: ctx.salonId } }),
        tx.rewards.findMany({ where: { salon_id: ctx.salonId, is_active: true }, orderBy: { points_cost: 'asc' } }),
        loyaltyBalance(tx, ctx.salonId, ctx.customerId),
        tx.reward_redemptions.findMany({ where: { salon_id: ctx.salonId, customer_id: ctx.customerId, status: 'issued', expires_at: { gt: new Date() } } }),
      ]);
      return { program_active: program?.is_active ?? false, balance, rewards: program?.is_active ? rewards : [], active_codes: redemptions };
    });
  }
}
