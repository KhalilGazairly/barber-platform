import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS } from '@barber/shared-types';
import {
  CreateServiceCategoryInput, CreateServiceInput, ServiceListQuery, SetBranchServicesInput, UpdateServiceInput,
  createServiceCategorySchema, createServiceSchema, serviceListQuery, setBranchServicesSchema, updateServiceSchema,
} from '@barber/validation';
import { RequestMeta, TenantContext } from '../../common/auth-context';
import { ReqMeta, RequirePermissions, Tenant } from '../../common/decorators/auth.decorators';
import { ApiZodBody, ApiZodQuery, zod } from '../../common/validation/zod';
import { ServicesService } from './services.service';

@ApiTags('services')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Salon-Id', required: true })
@Controller()
export class ServicesController {
  constructor(private readonly svc: ServicesService) {}

  @RequirePermissions(PERMISSIONS.SERVICES_READ)
  @Get('services')
  @ApiZodQuery(serviceListQuery)
  list(@Tenant() ctx: TenantContext, @Query(zod(serviceListQuery)) q: ServiceListQuery) {
    return this.svc.list(ctx, q);
  }

  @RequirePermissions(PERMISSIONS.SERVICES_MANAGE)
  @Post('services')
  @ApiZodBody(createServiceSchema)
  create(@Tenant() ctx: TenantContext, @Body(zod(createServiceSchema)) body: CreateServiceInput, @ReqMeta() meta: RequestMeta) {
    return this.svc.create(ctx, body, meta);
  }

  @RequirePermissions(PERMISSIONS.SERVICES_MANAGE)
  @Patch('services/:id')
  @ApiZodBody(updateServiceSchema)
  update(@Tenant() ctx: TenantContext, @Param('id', ParseUUIDPipe) id: string, @Body(zod(updateServiceSchema)) body: UpdateServiceInput, @ReqMeta() meta: RequestMeta) {
    return this.svc.update(ctx, id, body, meta);
  }

  @RequirePermissions(PERMISSIONS.SERVICES_READ)
  @Get('service-categories')
  categories(@Tenant() ctx: TenantContext) {
    return this.svc.listCategories(ctx);
  }

  @RequirePermissions(PERMISSIONS.SERVICES_MANAGE)
  @Post('service-categories')
  @ApiZodBody(createServiceCategorySchema)
  createCategory(@Tenant() ctx: TenantContext, @Body(zod(createServiceCategorySchema)) body: CreateServiceCategoryInput) {
    return this.svc.createCategory(ctx, body);
  }

  @RequirePermissions(PERMISSIONS.SERVICES_MANAGE)
  @Put('branches/:id/services')
  @ApiZodBody(setBranchServicesSchema)
  setBranchServices(@Tenant() ctx: TenantContext, @Param('id', ParseUUIDPipe) id: string, @Body(zod(setBranchServicesSchema)) body: SetBranchServicesInput, @ReqMeta() meta: RequestMeta) {
    return this.svc.setBranchServices(ctx, id, body, meta);
  }
}
