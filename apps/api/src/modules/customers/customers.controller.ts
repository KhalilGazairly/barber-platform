import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS } from '@barber/shared-types';
import {
  CreateCustomerInput, CreateCustomerNoteInput, CustomerListQuery, Pagination, SetConsentsInput, UpdateCustomerInput,
  createCustomerNoteSchema, createCustomerSchema, customerListQuery, pagination, setConsentsSchema, updateCustomerSchema,
} from '@barber/validation';
import { RequestMeta, TenantContext } from '../../common/auth-context';
import { ReqMeta, RequireAnyPermission, RequirePermissions, Tenant } from '../../common/decorators/auth.decorators';
import { ApiZodBody, ApiZodQuery, zod } from '../../common/validation/zod';
import { CustomersService } from './customers.service';

@ApiTags('customers')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Salon-Id', required: true })
@Controller('customers')
export class CustomersController {
  constructor(private readonly svc: CustomersService) {}

  @RequirePermissions(PERMISSIONS.CUSTOMERS_READ)
  @Get()
  @ApiZodQuery(customerListQuery)
  list(@Tenant() ctx: TenantContext, @Query(zod(customerListQuery)) q: CustomerListQuery) {
    return this.svc.list(ctx, q);
  }

  @RequirePermissions(PERMISSIONS.CUSTOMERS_MANAGE)
  @Post()
  @ApiZodBody(createCustomerSchema)
  create(@Tenant() ctx: TenantContext, @Body(zod(createCustomerSchema)) body: CreateCustomerInput, @ReqMeta() meta: RequestMeta) {
    return this.svc.create(ctx, body, meta);
  }

  @RequirePermissions(PERMISSIONS.CUSTOMERS_READ)
  @Get(':id')
  get(@Tenant() ctx: TenantContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.get(ctx, id);
  }

  @RequirePermissions(PERMISSIONS.CUSTOMERS_MANAGE)
  @Patch(':id')
  @ApiZodBody(updateCustomerSchema)
  update(@Tenant() ctx: TenantContext, @Param('id', ParseUUIDPipe) id: string, @Body(zod(updateCustomerSchema)) body: UpdateCustomerInput, @ReqMeta() meta: RequestMeta) {
    return this.svc.update(ctx, id, body, meta);
  }

  @RequirePermissions(PERMISSIONS.CUSTOMERS_MANAGE)
  @Put(':id/consents')
  @ApiZodBody(setConsentsSchema)
  consents(@Tenant() ctx: TenantContext, @Param('id', ParseUUIDPipe) id: string, @Body(zod(setConsentsSchema)) body: SetConsentsInput) {
    return this.svc.setConsents(ctx, id, body);
  }

  @RequirePermissions(PERMISSIONS.CUSTOMERS_READ)
  @Get(':id/visits')
  @ApiZodQuery(pagination)
  visits(@Tenant() ctx: TenantContext, @Param('id', ParseUUIDPipe) id: string, @Query(zod(pagination)) p: Pagination) {
    return this.svc.visits(ctx, id, p);
  }

  @RequirePermissions(PERMISSIONS.CUSTOMERS_READ, PERMISSIONS.POS_READ)
  @Get(':id/invoices')
  @ApiZodQuery(pagination)
  invoices(@Tenant() ctx: TenantContext, @Param('id', ParseUUIDPipe) id: string, @Query(zod(pagination)) p: Pagination) {
    return this.svc.invoices(ctx, id, p);
  }

  @RequireAnyPermission(PERMISSIONS.LOYALTY_READ, PERMISSIONS.MEMBERSHIPS_READ)
  @Get(':id/loyalty')
  loyalty(@Tenant() ctx: TenantContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.loyalty(ctx, id);
  }

  @RequirePermissions(PERMISSIONS.CUSTOMERS_NOTES)
  @Post(':id/notes')
  @ApiZodBody(createCustomerNoteSchema)
  note(@Tenant() ctx: TenantContext, @Param('id', ParseUUIDPipe) id: string, @Body(zod(createCustomerNoteSchema)) body: CreateCustomerNoteInput) {
    return this.svc.addNote(ctx, id, body);
  }
}
