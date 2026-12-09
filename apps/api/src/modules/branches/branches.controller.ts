import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS } from '@barber/shared-types';
import { CreateBranchInput, UpdateBranchInput, createBranchSchema, updateBranchSchema } from '@barber/validation';
import { RequestMeta, TenantContext } from '../../common/auth-context';
import { ReqMeta, RequireActiveSubscription, RequirePermissions, Tenant } from '../../common/decorators/auth.decorators';
import { ApiZodBody, zod } from '../../common/validation/zod';
import { BranchesService } from './branches.service';

@ApiTags('branches')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Salon-Id', required: true })
@Controller('branches')
export class BranchesController {
  constructor(private readonly branches: BranchesService) {}

  @RequirePermissions(PERMISSIONS.BRANCHES_READ)
  @Get()
  list(@Tenant() ctx: TenantContext) {
    return this.branches.list(ctx);
  }

  @RequirePermissions(PERMISSIONS.BRANCHES_MANAGE)
  @RequireActiveSubscription()
  @Post()
  @ApiZodBody(createBranchSchema)
  create(@Tenant() ctx: TenantContext, @Body(zod(createBranchSchema)) body: CreateBranchInput, @ReqMeta() meta: RequestMeta) {
    return this.branches.create(ctx, body, meta);
  }

  @RequirePermissions(PERMISSIONS.BRANCHES_READ)
  @Get(':id')
  get(@Tenant() ctx: TenantContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.branches.get(ctx, id);
  }

  @RequirePermissions(PERMISSIONS.BRANCHES_MANAGE)
  @Patch(':id')
  @ApiZodBody(updateBranchSchema)
  update(@Tenant() ctx: TenantContext, @Param('id', ParseUUIDPipe) id: string, @Body(zod(updateBranchSchema)) body: UpdateBranchInput, @ReqMeta() meta: RequestMeta) {
    return this.branches.update(ctx, id, body, meta);
  }
}
