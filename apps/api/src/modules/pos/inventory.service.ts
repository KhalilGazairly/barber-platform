import { Injectable } from '@nestjs/common';
import { Prisma, inventory_txn_type } from '@prisma/client';
import { ERROR_CODES } from '@barber/shared-types';
import { CreateProductInput, InventoryAdjustmentInput, UpdateProductInput } from '@barber/validation';
import { RequestMeta, TenantContext } from '../../common/auth-context';
import { AppError } from '../../common/errors/app-error';
import { TenantDb, Tx } from '../../database/tenant-db.service';
import { AuditService } from '../audit/audit.service';
import { assertBranchAccess } from '../branches/branches.service';
import { D } from './money';

export interface StockMove {
  salonId: string; branchId: string; productId: string; change: Prisma.Decimal; type: inventory_txn_type;
  invoiceItemId?: string | null; userId?: string | null; reason?: string | null; unitCost?: Prisma.Decimal | null;
}

/** Products and per-branch stock. Stock can never go negative (BR-P-9, D17). */
@Injectable()
export class InventoryService {
  constructor(private readonly db: TenantDb, private readonly audit: AuditService) {}

  /** Moves stock under a row lock and writes the immutable inventory ledger row. */
  async move(tx: Tx, m: StockMove): Promise<void> {
    const product = await tx.products.findFirst({ where: { id: m.productId, salon_id: m.salonId } });
    if (!product) throw AppError.notFound('Product');
    if (!product.track_inventory) return;
    await tx.$executeRaw`
      INSERT INTO branch_inventory (salon_id, branch_id, product_id) VALUES (${m.salonId}::uuid, ${m.branchId}::uuid, ${m.productId}::uuid)
      ON CONFLICT (branch_id, product_id) DO NOTHING`;
    const rows = await tx.$queryRaw<{ id: string; qty: Prisma.Decimal }[]>`
      SELECT id::text, quantity_on_hand AS qty FROM branch_inventory
       WHERE branch_id = ${m.branchId}::uuid AND product_id = ${m.productId}::uuid FOR UPDATE`;
    const after = D(rows[0].qty).plus(m.change);
    if (after.lessThan(0)) {
      throw AppError.unprocessable(ERROR_CODES.INSUFFICIENT_STOCK, `Not enough stock of ${product.name_ar}`, { product_id: product.id, on_hand: D(rows[0].qty).toFixed(2) });
    }
    await tx.branch_inventory.update({ where: { id: rows[0].id }, data: { quantity_on_hand: after } });
    await tx.inventory_transactions.create({
      data: {
        salon_id: m.salonId, branch_id: m.branchId, product_id: m.productId, type: m.type, quantity_change: m.change, quantity_after: after,
        unit_cost: m.unitCost ?? null, invoice_item_id: m.invoiceItemId ?? null, reason: m.reason ?? null, created_by_user_id: m.userId ?? null,
      },
    });
  }

  products(ctx: TenantContext, includeInactive = false) {
    return this.db.run(ctx.db, (tx) =>
      tx.products.findMany({ where: { salon_id: ctx.salonId, ...(includeInactive ? {} : { is_active: true }) }, orderBy: { name_ar: 'asc' } }),
    );
  }

  createProduct(ctx: TenantContext, input: CreateProductInput, meta: RequestMeta) {
    return this.db.run(ctx.db, async (tx) => {
      const p = await tx.products.create({
        data: {
          salon_id: ctx.salonId, sku: input.sku ?? null, name_ar: input.name_ar, name_en: input.name_en ?? null, price: D(input.price),
          cost_price: input.cost_price !== undefined ? D(input.cost_price) : null, track_inventory: input.track_inventory,
        },
      });
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: 'product.create', entityType: 'product', entityId: p.id, after: p, meta });
      return p;
    });
  }

  updateProduct(ctx: TenantContext, id: string, input: UpdateProductInput, meta: RequestMeta) {
    return this.db.run(ctx.db, async (tx) => {
      const before = await tx.products.findFirst({ where: { id, salon_id: ctx.salonId } });
      if (!before) throw AppError.notFound('Product');
      const p = await tx.products.update({
        where: { id },
        data: {
          sku: input.sku, name_ar: input.name_ar, name_en: input.name_en, track_inventory: input.track_inventory, is_active: input.is_active,
          price: input.price !== undefined ? D(input.price) : undefined, cost_price: input.cost_price !== undefined ? D(input.cost_price) : undefined,
        },
      });
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: 'product.update', entityType: 'product', entityId: id, before, after: p, meta });
      return p;
    });
  }

  stock(ctx: TenantContext, branchId: string) {
    assertBranchAccess(ctx, branchId);
    return this.db.run(ctx.db, (tx) =>
      tx.branch_inventory.findMany({
        where: { salon_id: ctx.salonId, branch_id: branchId },
        include: { products: { select: { id: true, name_ar: true, name_en: true, sku: true, price: true } } },
        orderBy: { updated_at: 'desc' },
      }),
    );
  }

  adjust(ctx: TenantContext, input: InventoryAdjustmentInput, meta: RequestMeta) {
    assertBranchAccess(ctx, input.branch_id);
    return this.db.run(ctx.db, async (tx) => {
      const branch = await tx.branches.findFirst({ where: { id: input.branch_id, salon_id: ctx.salonId } });
      if (!branch) throw AppError.notFound('Branch');
      const change = D(input.quantity_change);
      if (input.type === 'purchase' && change.lessThan(0)) throw AppError.badRequest('Purchases must increase stock');
      await this.move(tx, {
        salonId: ctx.salonId, branchId: input.branch_id, productId: input.product_id, change, type: input.type,
        userId: ctx.userId, reason: input.reason ?? null, unitCost: input.unit_cost !== undefined ? D(input.unit_cost) : null,
      });
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: 'inventory.adjust', entityType: 'product', entityId: input.product_id, after: input, meta });
      return tx.branch_inventory.findFirstOrThrow({ where: { branch_id: input.branch_id, product_id: input.product_id } });
    });
  }
}
