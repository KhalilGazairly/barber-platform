import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS } from '@barber/shared-types';
import {
  PlatformListQuery, RecordPlatformPaymentInput, UpdateSalonStatusInput, UpsertPlanInput,
  platformListQuery, recordPlatformPaymentSchema, updateSalonStatusSchema, upsertPlanSchema,
} from '@barber/validation';
import { RequestMeta, UserPrincipal } from '../../common/auth-context';
import { CurrentUser, PlatformAdmin, ReqMeta } from '../../common/decorators/auth.decorators';
import { ApiZodBody, ApiZodQuery, zod } from '../../common/validation/zod';
import { PlatformAdminService } from './platform-admin.service';

@ApiTags('platform-admin')
@ApiBearerAuth()
@Controller('platform/admin')
export class PlatformAdminController {
  constructor(private readonly svc: PlatformAdminService) {}

  @PlatformAdmin(PERMISSIONS.PLATFORM_SALONS_MANAGE)
  @Get('overview')
  overview(@CurrentUser() admin: UserPrincipal) {
    return this.svc.overview(admin);
  }

  @PlatformAdmin(PERMISSIONS.PLATFORM_SALONS_MANAGE)
  @Get('salons')
  @ApiZodQuery(platformListQuery)
  salons(@CurrentUser() admin: UserPrincipal, @Query(zod(platformListQuery)) q: PlatformListQuery) {
    return this.svc.listSalons(admin, q);
  }

  @PlatformAdmin(PERMISSIONS.PLATFORM_SALONS_MANAGE)
  @Patch('salons/:id/status')
  @ApiZodBody(updateSalonStatusSchema)
  salonStatus(@CurrentUser() admin: UserPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body(zod(updateSalonStatusSchema)) body: UpdateSalonStatusInput, @ReqMeta() meta: RequestMeta) {
    return this.svc.updateSalonStatus(admin, id, body, meta);
  }

  @PlatformAdmin(PERMISSIONS.PLATFORM_PLANS_MANAGE)
  @Get('plans')
  plans() {
    return this.svc.listPlans();
  }

  @PlatformAdmin(PERMISSIONS.PLATFORM_PLANS_MANAGE)
  @Post('plans')
  @ApiZodBody(upsertPlanSchema)
  upsertPlan(@CurrentUser() admin: UserPrincipal, @Body(zod(upsertPlanSchema)) body: UpsertPlanInput, @ReqMeta() meta: RequestMeta) {
    return this.svc.upsertPlan(admin, body, meta);
  }

  @PlatformAdmin(PERMISSIONS.PLATFORM_SUBSCRIPTIONS_MANAGE)
  @Get('subscriptions')
  @ApiZodQuery(platformListQuery)
  subscriptions(@CurrentUser() admin: UserPrincipal, @Query(zod(platformListQuery)) q: PlatformListQuery) {
    return this.svc.listSubscriptions(admin, q);
  }

  @PlatformAdmin(PERMISSIONS.PLATFORM_PAYMENTS_MANAGE)
  @Get('payments')
  @ApiZodQuery(platformListQuery)
  payments(@CurrentUser() admin: UserPrincipal, @Query(zod(platformListQuery)) q: PlatformListQuery) {
    return this.svc.listPayments(admin, q);
  }

  @PlatformAdmin(PERMISSIONS.PLATFORM_PAYMENTS_MANAGE)
  @Post('payments')
  @ApiZodBody(recordPlatformPaymentSchema)
  recordPayment(@CurrentUser() admin: UserPrincipal, @Body(zod(recordPlatformPaymentSchema)) body: RecordPlatformPaymentInput, @ReqMeta() meta: RequestMeta) {
    return this.svc.recordPayment(admin, body, meta);
  }

  @PlatformAdmin(PERMISSIONS.PLATFORM_USERS_MANAGE)
  @Get('users')
  users() {
    return this.svc.listPlatformUsers();
  }

  @PlatformAdmin(PERMISSIONS.PLATFORM_AUDIT_READ)
  @Get('audit-logs')
  @ApiZodQuery(platformListQuery)
  auditLogs(@Query(zod(platformListQuery)) q: PlatformListQuery) {
    return this.svc.auditLogs(q);
  }
}
