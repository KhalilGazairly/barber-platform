import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { PERMISSIONS } from '@barber/shared-types';
import {
  CancelSubscriptionInput, ChangeSubscriptionInput, RegisterInput,
  cancelSubscriptionSchema, changeSubscriptionSchema, registerSchema,
} from '@barber/validation';
import { RequestMeta, TenantContext } from '../../common/auth-context';
import { Public, ReqMeta, RequirePermissions, Tenant } from '../../common/decorators/auth.decorators';
import { ApiZodBody, zod } from '../../common/validation/zod';
import { RegistrationService } from './registration.service';
import { SubscriptionService } from './subscription.service';

@ApiTags('auth')
@Controller('auth')
export class RegisterController {
  constructor(private readonly registration: RegistrationService) {}

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('register')
  @ApiOperation({ summary: 'Self registration: owner account + salon + first branch + settings + trial' })
  @ApiZodBody(registerSchema)
  register(@Body(zod(registerSchema)) body: RegisterInput, @ReqMeta() meta: RequestMeta) {
    return this.registration.registerOwner(body, meta);
  }
}

@ApiTags('platform')
@Controller('platform')
export class PlatformController {
  constructor(
    private readonly registration: RegistrationService,
    private readonly subscriptions: SubscriptionService,
  ) {}

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('salons/register')
  @ApiOperation({ summary: 'Alias of POST /auth/register (salon self registration)' })
  @ApiZodBody(registerSchema)
  register(@Body(zod(registerSchema)) body: RegisterInput, @ReqMeta() meta: RequestMeta) {
    return this.registration.registerOwner(body, meta);
  }

  @Public()
  @Get('plans')
  @ApiOperation({ summary: 'Active subscription plans' })
  plans() {
    return this.subscriptions.listPlans();
  }

  @ApiBearerAuth()
  @RequirePermissions(PERMISSIONS.SUBSCRIPTION_READ)
  @Get('subscriptions/current')
  current(@Tenant() ctx: TenantContext) {
    return this.subscriptions.current(ctx);
  }

  @ApiBearerAuth()
  @RequirePermissions(PERMISSIONS.SUBSCRIPTION_MANAGE)
  @Post('subscriptions')
  @ApiOperation({ summary: 'Choose / change the subscription plan' })
  @ApiZodBody(changeSubscriptionSchema)
  change(@Tenant() ctx: TenantContext, @Body(zod(changeSubscriptionSchema)) body: ChangeSubscriptionInput, @ReqMeta() meta: RequestMeta) {
    return this.subscriptions.changePlan(ctx, body.plan_code, meta);
  }

  @ApiBearerAuth()
  @RequirePermissions(PERMISSIONS.SUBSCRIPTION_MANAGE)
  @Post('subscriptions/cancel')
  @HttpCode(200)
  @ApiZodBody(cancelSubscriptionSchema)
  cancel(@Tenant() ctx: TenantContext, @Body(zod(cancelSubscriptionSchema)) body: CancelSubscriptionInput, @ReqMeta() meta: RequestMeta) {
    return this.subscriptions.cancel(ctx, body, meta);
  }

  @ApiBearerAuth()
  @RequirePermissions(PERMISSIONS.SUBSCRIPTION_READ)
  @Get('payments')
  @ApiOperation({ summary: 'Payments this salon made to the platform' })
  payments(@Tenant() ctx: TenantContext) {
    return this.subscriptions.salonPayments(ctx);
  }
}
