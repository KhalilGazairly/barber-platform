import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { PERMISSIONS } from '@barber/shared-types';
import {
  CreateMembershipPlanInput, CreateRewardInput, CustomerRedeemInput, LoyaltyAdjustInput, LoyaltyProgramInput, RedeemInput, UseMembershipInput,
  createMembershipPlanSchema, createRewardSchema, customerRedeemSchema, loyaltyAdjustSchema, loyaltyProgramSchema, redeemSchema, useMembershipSchema,
} from '@barber/validation';
import { CustomerContext, RequestMeta, TenantContext } from '../../common/auth-context';
import {
  CurrentCustomer, CustomerRoute, ReqMeta, RequireAnyPermission, RequirePermissions, Tenant,
} from '../../common/decorators/auth.decorators';
import { ApiZodBody, ApiZodQuery, zod } from '../../common/validation/zod';
import { LoyaltyService } from './loyalty.service';
import { MembershipsService } from './memberships.service';

const activeSchema = z.object({ is_active: z.boolean() });
const allQuery = z.object({ include_inactive: z.enum(['true', 'false']).optional() });

@ApiTags('loyalty')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Salon-Id', required: true })
@Controller()
export class LoyaltyController {
  constructor(private readonly loyalty: LoyaltyService, private readonly memberships: MembershipsService) {}

  @RequirePermissions(PERMISSIONS.LOYALTY_READ) @Get('loyalty/program')
  program(@Tenant() c: TenantContext) {
    return this.loyalty.program(c);
  }

  @RequirePermissions(PERMISSIONS.LOYALTY_MANAGE) @Put('loyalty/program') @ApiZodBody(loyaltyProgramSchema)
  updateProgram(@Tenant() c: TenantContext, @Body(zod(loyaltyProgramSchema)) b: LoyaltyProgramInput, @ReqMeta() m: RequestMeta) {
    return this.loyalty.updateProgram(c, b, m);
  }

  @RequirePermissions(PERMISSIONS.LOYALTY_READ) @Get('loyalty/rewards') @ApiZodQuery(allQuery)
  rewards(@Tenant() c: TenantContext, @Query(zod(allQuery)) q: z.infer<typeof allQuery>) {
    return this.loyalty.rewards(c, q.include_inactive !== 'true');
  }

  @RequirePermissions(PERMISSIONS.LOYALTY_MANAGE) @Post('loyalty/rewards') @ApiZodBody(createRewardSchema)
  createReward(@Tenant() c: TenantContext, @Body(zod(createRewardSchema)) b: CreateRewardInput, @ReqMeta() m: RequestMeta) {
    return this.loyalty.createReward(c, b, m);
  }

  @RequirePermissions(PERMISSIONS.LOYALTY_MANAGE) @Patch('loyalty/rewards/:id') @ApiZodBody(activeSchema)
  setReward(@Tenant() c: TenantContext, @Param('id', ParseUUIDPipe) id: string, @Body(zod(activeSchema)) b: z.infer<typeof activeSchema>) {
    return this.loyalty.setRewardActive(c, id, b.is_active);
  }

  @RequirePermissions(PERMISSIONS.LOYALTY_REDEEM) @Post('loyalty/redeem') @ApiOperation({ summary: 'Redeem points for a reward code' }) @ApiZodBody(redeemSchema)
  redeem(@Tenant() c: TenantContext, @Body(zod(redeemSchema)) b: RedeemInput, @ReqMeta() m: RequestMeta) {
    return this.loyalty.redeemByStaff(c, b, m);
  }

  @RequirePermissions(PERMISSIONS.LOYALTY_MANAGE) @Post('loyalty/adjust') @ApiZodBody(loyaltyAdjustSchema)
  adjust(@Tenant() c: TenantContext, @Body(zod(loyaltyAdjustSchema)) b: LoyaltyAdjustInput, @ReqMeta() m: RequestMeta) {
    return this.loyalty.adjust(c, b, m);
  }

  @RequirePermissions(PERMISSIONS.MEMBERSHIPS_READ) @Get('memberships/plans') @ApiZodQuery(allQuery)
  plans(@Tenant() c: TenantContext, @Query(zod(allQuery)) q: z.infer<typeof allQuery>) {
    return this.memberships.plans(c, q.include_inactive !== 'true');
  }

  @RequirePermissions(PERMISSIONS.MEMBERSHIPS_MANAGE) @Post('memberships/plans') @ApiZodBody(createMembershipPlanSchema)
  createPlan(@Tenant() c: TenantContext, @Body(zod(createMembershipPlanSchema)) b: CreateMembershipPlanInput, @ReqMeta() m: RequestMeta) {
    return this.memberships.createPlan(c, b, m);
  }

  @RequirePermissions(PERMISSIONS.MEMBERSHIPS_MANAGE) @Patch('memberships/plans/:id') @ApiZodBody(activeSchema)
  setPlan(@Tenant() c: TenantContext, @Param('id', ParseUUIDPipe) id: string, @Body(zod(activeSchema)) b: z.infer<typeof activeSchema>) {
    return this.memberships.setPlanActive(c, id, b.is_active);
  }

  @RequirePermissions(PERMISSIONS.MEMBERSHIPS_READ) @Get('customers/:id/memberships')
  customerMemberships(@Tenant() c: TenantContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.memberships.customerMemberships(c, id);
  }

  @RequireAnyPermission(PERMISSIONS.MEMBERSHIPS_USE, PERMISSIONS.MEMBERSHIPS_MANAGE) @Post('memberships/:id/use') @HttpCode(200) @ApiZodBody(useMembershipSchema)
  use(@Tenant() c: TenantContext, @Param('id', ParseUUIDPipe) id: string, @Body(zod(useMembershipSchema)) b: UseMembershipInput, @ReqMeta() m: RequestMeta) {
    return this.memberships.use(c, id, b, m);
  }

  @RequirePermissions(PERMISSIONS.MEMBERSHIPS_MANAGE) @Post('memberships/:id/cancel') @HttpCode(200)
  cancel(@Tenant() c: TenantContext, @Param('id', ParseUUIDPipe) id: string, @ReqMeta() m: RequestMeta) {
    return this.memberships.cancel(c, id, m);
  }
}

@ApiTags('customer-app')
@ApiBearerAuth()
@Controller('customer')
export class CustomerLoyaltyController {
  constructor(private readonly loyalty: LoyaltyService, private readonly memberships: MembershipsService) {}

  @CustomerRoute() @Get('loyalty/rewards')
  rewards(@CurrentCustomer() c: CustomerContext) {
    return this.loyalty.customerRewards(c);
  }

  @CustomerRoute() @Post('loyalty/redeem') @ApiZodBody(customerRedeemSchema)
  redeem(@CurrentCustomer() c: CustomerContext, @Body(zod(customerRedeemSchema)) b: CustomerRedeemInput) {
    return this.loyalty.redeemByCustomer(c, b.reward_id, b.idempotency_key);
  }

  @CustomerRoute() @Get('memberships')
  myMemberships(@CurrentCustomer() c: CustomerContext) {
    return this.memberships.forCustomer(c);
  }
}
