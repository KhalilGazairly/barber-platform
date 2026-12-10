import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { PERMISSIONS } from '@barber/shared-types';
import {
  AddInvoiceItemsInput, ApplyRewardInput, CashCloseInput, CashClosingsQuery, CashDayQuery, cashCloseSchema, cashClosingsQuery, cashDayQuery, CreateExpenseInput, CreateInvoiceInput, CreateProductInput, ExpenseListQuery,
  InventoryAdjustmentInput, InvoiceListQuery, PaymentInput, PaymentListQuery, RefundInput, SellMembershipInput, UpdateProductInput, VoidInput,
  addInvoiceItemsSchema, applyRewardSchema, createExpenseSchema, createInvoiceSchema, createProductSchema, expenseListQuery,
  inventoryAdjustmentSchema, invoiceListQuery, paymentListQuery, paymentSchema, refundSchema, sellMembershipSchema, updateProductSchema, voidSchema,
} from '@barber/validation';
import { RequestMeta, TenantContext } from '../../common/auth-context';
import { ReqMeta, RequireActiveSubscription, RequireAnyPermission, RequirePermissions, Tenant } from '../../common/decorators/auth.decorators';
import { ApiZodBody, ApiZodQuery, zod } from '../../common/validation/zod';
import { CashClosingService } from './cash-closing.service';
import { ExpensesService } from './expenses.service';
import { InventoryService } from './inventory.service';
import { PosService } from './pos.service';

const branchQuery = z.object({ branch_id: z.uuid() });
const productListQuery = z.object({ include_inactive: z.enum(['true', 'false']).optional() });

@ApiTags('pos')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Salon-Id', required: true })
@Controller()
export class PosController {
  constructor(private readonly pos: PosService) {}

  @RequirePermissions(PERMISSIONS.POS_READ) @Get('invoices') @ApiZodQuery(invoiceListQuery)
  list(@Tenant() c: TenantContext, @Query(zod(invoiceListQuery)) q: InvoiceListQuery) {
    return this.pos.list(c, q);
  }

  @RequirePermissions(PERMISSIONS.POS_MANAGE) @RequireActiveSubscription() @Post('invoices')
  @ApiOperation({ summary: 'Create a draft invoice (optionally from an appointment or queue entry)' }) @ApiZodBody(createInvoiceSchema)
  create(@Tenant() c: TenantContext, @Body(zod(createInvoiceSchema)) b: CreateInvoiceInput, @ReqMeta() m: RequestMeta) {
    return this.pos.create(c, b, m);
  }

  @RequirePermissions(PERMISSIONS.POS_MANAGE) @RequireActiveSubscription() @Post('appointments/:id/checkout')
  @ApiOperation({ summary: 'Checkout: draft invoice from an appointment' })
  checkout(@Tenant() c: TenantContext, @Param('id', ParseUUIDPipe) id: string, @ReqMeta() m: RequestMeta) {
    return this.pos.checkoutAppointment(c, id, m);
  }

  @RequirePermissions(PERMISSIONS.POS_READ) @Get('invoices/:id')
  get(@Tenant() c: TenantContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.pos.get(c, id);
  }

  @RequirePermissions(PERMISSIONS.POS_MANAGE) @Post('invoices/:id/items') @HttpCode(200) @ApiZodBody(addInvoiceItemsSchema)
  addItems(@Tenant() c: TenantContext, @Param('id', ParseUUIDPipe) id: string, @Body(zod(addInvoiceItemsSchema)) b: AddInvoiceItemsInput, @ReqMeta() m: RequestMeta) {
    return this.pos.addItems(c, id, b, m);
  }

  @RequirePermissions(PERMISSIONS.POS_MANAGE) @Delete('invoices/:id/items/:itemId')
  removeItem(@Tenant() c: TenantContext, @Param('id', ParseUUIDPipe) id: string, @Param('itemId', ParseUUIDPipe) itemId: string, @ReqMeta() m: RequestMeta) {
    return this.pos.removeItem(c, id, itemId, m);
  }

  @RequireAnyPermission(PERMISSIONS.POS_MANAGE, PERMISSIONS.LOYALTY_REDEEM) @Post('invoices/:id/apply-reward') @HttpCode(200) @ApiZodBody(applyRewardSchema)
  applyReward(@Tenant() c: TenantContext, @Param('id', ParseUUIDPipe) id: string, @Body(zod(applyRewardSchema)) b: ApplyRewardInput, @ReqMeta() m: RequestMeta) {
    return this.pos.applyReward(c, id, b.code, m);
  }

  @RequirePermissions(PERMISSIONS.POS_MANAGE) @RequireActiveSubscription() @Post('invoices/:id/issue') @HttpCode(200)
  @ApiOperation({ summary: 'Issue: assigns the invoice number, locks items and moves stock' })
  issue(@Tenant() c: TenantContext, @Param('id', ParseUUIDPipe) id: string, @ReqMeta() m: RequestMeta) {
    return this.pos.issue(c, id, m);
  }

  @RequirePermissions(PERMISSIONS.POS_MANAGE) @Post('invoices/:id/payments') @ApiOperation({ summary: 'Record an onsite payment (split/partial supported)' }) @ApiZodBody(paymentSchema)
  pay(@Tenant() c: TenantContext, @Param('id', ParseUUIDPipe) id: string, @Body(zod(paymentSchema)) b: PaymentInput, @ReqMeta() m: RequestMeta) {
    return this.pos.pay(c, id, b, m);
  }

  @RequirePermissions(PERMISSIONS.POS_REFUND) @Post('invoices/:id/refunds') @ApiZodBody(refundSchema)
  refund(@Tenant() c: TenantContext, @Param('id', ParseUUIDPipe) id: string, @Body(zod(refundSchema)) b: RefundInput, @ReqMeta() m: RequestMeta) {
    return this.pos.refund(c, id, b, m);
  }

  @RequirePermissions(PERMISSIONS.POS_VOID) @Post('invoices/:id/void') @HttpCode(200) @ApiZodBody(voidSchema)
  void(@Tenant() c: TenantContext, @Param('id', ParseUUIDPipe) id: string, @Body(zod(voidSchema)) b: VoidInput, @ReqMeta() m: RequestMeta) {
    return this.pos.void(c, id, b.reason, m);
  }

  @RequirePermissions(PERMISSIONS.POS_READ) @Get('payments') @ApiZodQuery(paymentListQuery)
  payments(@Tenant() c: TenantContext, @Query(zod(paymentListQuery)) q: PaymentListQuery) {
    return this.pos.listPayments(c, q);
  }

  @RequirePermissions(PERMISSIONS.POS_MANAGE) @RequireActiveSubscription() @Post('customers/:id/memberships')
  @ApiOperation({ summary: 'Sell a membership: issues an invoice; the membership activates when it is paid' }) @ApiZodBody(sellMembershipSchema)
  sellMembership(@Tenant() c: TenantContext, @Param('id', ParseUUIDPipe) id: string, @Body(zod(sellMembershipSchema)) b: SellMembershipInput, @ReqMeta() m: RequestMeta) {
    return this.pos.sellMembership(c, id, b, m);
  }
}

@ApiTags('inventory')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Salon-Id', required: true })
@Controller()
export class InventoryController {
  constructor(private readonly inv: InventoryService) {}

  @RequirePermissions(PERMISSIONS.POS_READ) @Get('products') @ApiZodQuery(productListQuery)
  products(@Tenant() c: TenantContext, @Query(zod(productListQuery)) q: z.infer<typeof productListQuery>) {
    return this.inv.products(c, q.include_inactive === 'true');
  }

  @RequirePermissions(PERMISSIONS.INVENTORY_MANAGE) @Post('products') @ApiZodBody(createProductSchema)
  createProduct(@Tenant() c: TenantContext, @Body(zod(createProductSchema)) b: CreateProductInput, @ReqMeta() m: RequestMeta) {
    return this.inv.createProduct(c, b, m);
  }

  @RequirePermissions(PERMISSIONS.INVENTORY_MANAGE) @Patch('products/:id') @ApiZodBody(updateProductSchema)
  updateProduct(@Tenant() c: TenantContext, @Param('id', ParseUUIDPipe) id: string, @Body(zod(updateProductSchema)) b: UpdateProductInput, @ReqMeta() m: RequestMeta) {
    return this.inv.updateProduct(c, id, b, m);
  }

  @RequirePermissions(PERMISSIONS.POS_READ) @Get('inventory') @ApiZodQuery(branchQuery)
  stock(@Tenant() c: TenantContext, @Query(zod(branchQuery)) q: z.infer<typeof branchQuery>) {
    return this.inv.stock(c, q.branch_id);
  }

  @RequirePermissions(PERMISSIONS.INVENTORY_MANAGE) @Post('inventory/adjustments') @ApiZodBody(inventoryAdjustmentSchema)
  adjust(@Tenant() c: TenantContext, @Body(zod(inventoryAdjustmentSchema)) b: InventoryAdjustmentInput, @ReqMeta() m: RequestMeta) {
    return this.inv.adjust(c, b, m);
  }
}

@ApiTags('expenses')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Salon-Id', required: true })
@Controller('expenses')
export class ExpensesController {
  constructor(private readonly svc: ExpensesService) {}

  @RequireAnyPermission(PERMISSIONS.EXPENSES_READ, PERMISSIONS.EXPENSES_MANAGE) @Get() @ApiZodQuery(expenseListQuery)
  list(@Tenant() c: TenantContext, @Query(zod(expenseListQuery)) q: ExpenseListQuery) {
    return this.svc.list(c, q);
  }

  @RequirePermissions(PERMISSIONS.EXPENSES_MANAGE) @Post() @ApiZodBody(createExpenseSchema)
  create(@Tenant() c: TenantContext, @Body(zod(createExpenseSchema)) b: CreateExpenseInput, @ReqMeta() m: RequestMeta) {
    return this.svc.create(c, b, m);
  }

  @RequirePermissions(PERMISSIONS.EXPENSES_VOID) @Post(':id/void') @HttpCode(200) @ApiZodBody(voidSchema)
  void(@Tenant() c: TenantContext, @Param('id', ParseUUIDPipe) id: string, @Body(zod(voidSchema)) b: VoidInput, @ReqMeta() m: RequestMeta) {
    return this.svc.void(c, id, b.reason, m);
  }
}

@ApiTags('cash-closings')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Salon-Id', required: true })
@Controller('cash-closings')
export class CashClosingController {
  constructor(private readonly svc: CashClosingService) {}

  @RequireAnyPermission(PERMISSIONS.CASH_CLOSE, PERMISSIONS.REPORTS_READ) @Get('preview') @ApiZodQuery(cashDayQuery)
  @ApiOperation({ summary: "A branch day's drawer figures (expected cash, collections and refunds by method, open invoices) and its closing, if any" })
  preview(@Tenant() c: TenantContext, @Query(zod(cashDayQuery)) q: CashDayQuery) {
    return this.svc.preview(c, q);
  }

  @RequireAnyPermission(PERMISSIONS.CASH_CLOSE, PERMISSIONS.REPORTS_READ) @Get() @ApiZodQuery(cashClosingsQuery)
  list(@Tenant() c: TenantContext, @Query(zod(cashClosingsQuery)) q: CashClosingsQuery) {
    return this.svc.list(c, q);
  }

  @RequirePermissions(PERMISSIONS.CASH_CLOSE) @Post() @ApiZodBody(cashCloseSchema as never)
  @ApiOperation({ summary: 'Close the day: record the counted cash and the float kept; one live closing per branch and day' })
  close(@Tenant() c: TenantContext, @Body(zod(cashCloseSchema)) b: CashCloseInput, @ReqMeta() m: RequestMeta) {
    return this.svc.close(c, b, m);
  }

  @RequirePermissions(PERMISSIONS.CASH_REOPEN) @Post(':id/void') @HttpCode(200) @ApiZodBody(voidSchema)
  @ApiOperation({ summary: 'Void a closing (with a reason) so the day can be closed again' })
  void(@Tenant() c: TenantContext, @Param('id', ParseUUIDPipe) id: string, @Body(zod(voidSchema)) b: VoidInput, @ReqMeta() m: RequestMeta) {
    return this.svc.void(c, id, b.reason, m);
  }
}
