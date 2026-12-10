import { z } from 'zod';
import { isoDate, isoDateTime, money, nonEmpty, positiveMoney } from './common';

const paymentMethod = z.enum(['cash', 'card', 'mobile_wallet', 'bank_transfer']);

export const invoiceItemInput = z
  .object({
    item_type: z.enum(['service', 'product', 'membership', 'custom']),
    service_id: z.uuid().optional(),
    product_id: z.uuid().optional(),
    membership_plan_id: z.uuid().optional(),
    staff_id: z.uuid().optional(),
    description: z.string().trim().min(1).max(200).optional(),
    quantity: z.number().positive().max(1000).default(1),
    /** Required for custom items; for services/products defaults to the catalog price. */
    unit_price: money.optional(),
    discount_amount: money.default('0'),
  })
  .refine((v) => v.item_type !== 'service' || !!v.service_id, { message: 'service_id required', path: ['service_id'] })
  .refine((v) => v.item_type !== 'product' || !!v.product_id, { message: 'product_id required', path: ['product_id'] })
  .refine((v) => v.item_type !== 'membership' || !!v.membership_plan_id, { message: 'membership_plan_id required', path: ['membership_plan_id'] })
  .refine((v) => v.item_type !== 'custom' || (!!v.description && v.unit_price !== undefined), { message: 'custom items need description and unit_price' });
export type InvoiceItemInput = z.infer<typeof invoiceItemInput>;

export const createInvoiceSchema = z.object({
  branch_id: z.uuid(),
  customer_id: z.uuid().optional(),
  /** Checkout of a completed appointment: items are generated from its snapshots. */
  appointment_id: z.uuid().optional(),
  /** Checkout of a served queue entry. */
  queue_entry_id: z.uuid().optional(),
  items: z.array(invoiceItemInput).max(100).default([]),
  notes: z.string().max(500).optional(),
});
export type CreateInvoiceInput = z.infer<typeof createInvoiceSchema>;

export const addInvoiceItemsSchema = z.object({ items: z.array(invoiceItemInput).min(1).max(100) });
export type AddInvoiceItemsInput = z.infer<typeof addInvoiceItemsSchema>;

export const paymentSchema = z.object({
  method: paymentMethod,
  amount: positiveMoney,
  reference: z.string().max(120).optional(),
  idempotency_key: z.string().min(8).max(100).optional(),
});
export type PaymentInput = z.infer<typeof paymentSchema>;

export const refundSchema = z.object({
  amount: positiveMoney,
  method: paymentMethod,
  reason: nonEmpty(300),
  payment_id: z.uuid().optional(),
  idempotency_key: z.string().min(8).max(100).optional(),
});
export type RefundInput = z.infer<typeof refundSchema>;

export const voidSchema = z.object({ reason: nonEmpty(300) });
export type VoidInput = z.infer<typeof voidSchema>;

export const applyRewardSchema = z.object({ code: z.string().trim().min(4).max(40) });
export type ApplyRewardInput = z.infer<typeof applyRewardSchema>;

export const invoiceListQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  page_size: z.coerce.number().int().min(1).max(100).default(20),
  branch_id: z.uuid().optional(),
  customer_id: z.uuid().optional(),
  status: z.enum(['draft', 'issued', 'partially_paid', 'paid', 'voided', 'refunded', 'partially_refunded']).optional(),
  from: isoDateTime.optional(),
  to: isoDateTime.optional(),
});
export type InvoiceListQuery = z.infer<typeof invoiceListQuery>;

export const paymentListQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  page_size: z.coerce.number().int().min(1).max(200).default(50),
  branch_id: z.uuid().optional(),
  method: paymentMethod.optional(),
  from: isoDateTime.optional(),
  to: isoDateTime.optional(),
});
export type PaymentListQuery = z.infer<typeof paymentListQuery>;

export const createExpenseSchema = z.object({
  branch_id: z.uuid().optional(),
  category: z.enum(['rent', 'salaries', 'utilities', 'supplies', 'marketing', 'maintenance', 'other']),
  amount: positiveMoney,
  expense_date: isoDate,
  payment_method: paymentMethod.default('cash'),
  description: z.string().max(500).optional(),
  receipt_url: z.url().max(500).optional(),
  idempotency_key: z.string().min(8).max(100).optional(),
});
export type CreateExpenseInput = z.infer<typeof createExpenseSchema>;

export const expenseListQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  page_size: z.coerce.number().int().min(1).max(100).default(50),
  branch_id: z.uuid().optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  include_voided: z.enum(['true', 'false']).optional().transform((v) => v === 'true'),
});
export type ExpenseListQuery = z.infer<typeof expenseListQuery>;

export const createProductSchema = z.object({
  sku: z.string().max(60).optional(),
  name_ar: nonEmpty(120),
  name_en: z.string().max(120).optional(),
  price: money,
  cost_price: money.optional(),
  track_inventory: z.boolean().default(true),
});
export type CreateProductInput = z.infer<typeof createProductSchema>;

export const updateProductSchema = createProductSchema.partial().extend({ is_active: z.boolean().optional() });
export type UpdateProductInput = z.infer<typeof updateProductSchema>;

export const inventoryAdjustmentSchema = z.object({
  branch_id: z.uuid(),
  product_id: z.uuid(),
  type: z.enum(['purchase', 'adjustment', 'return']),
  quantity_change: z.number().refine((n) => n !== 0, 'must not be zero'),
  unit_cost: money.optional(),
  reason: z.string().max(300).optional(),
});
export type InventoryAdjustmentInput = z.infer<typeof inventoryAdjustmentSchema>;

/* --------------------------------------------------------------- day close */
export const cashDayQuery = z.object({ branch_id: z.uuid().optional(), date: isoDate.optional() });
export type CashDayQuery = z.infer<typeof cashDayQuery>;

export const cashCloseSchema = z
  .object({
    branch_id: z.uuid().optional(),
    business_date: isoDate,
    /** Cash counted in the drawer at closing. */
    counted_cash: money,
    /** Cash left in the drawer as tomorrow's opening float; the rest is taken out (deposited). */
    float_kept: money.default('0'),
    /** Overrides the opening float carried from the previous closing (e.g. the first day). */
    opening_float: money.optional(),
    notes: z.string().trim().max(500).optional(),
    idempotency_key: z.string().min(8).max(100).optional(),
  })
  .refine((v) => Number(v.float_kept) <= Number(v.counted_cash), { message: 'float_kept cannot exceed counted_cash', path: ['float_kept'] });
export type CashCloseInput = z.infer<typeof cashCloseSchema>;

export const cashClosingsQuery = z.object({ branch_id: z.uuid().optional(), from: isoDate.optional(), to: isoDate.optional() });
export type CashClosingsQuery = z.infer<typeof cashClosingsQuery>;
