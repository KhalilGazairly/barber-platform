import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { PERMISSIONS } from '@barber/shared-types';
import {
  CommissionQuery, CreateCommissionRuleInput, CreatePayoutInput, EndCommissionRuleInput, VoidInput,
  commissionQuery, createCommissionRuleSchema, createPayoutSchema, endCommissionRuleSchema, voidSchema,
} from '@barber/validation';
import { RequestMeta, TenantContext } from '../../common/auth-context';
import { ReqMeta, RequireAnyPermission, RequirePermissions, Tenant } from '../../common/decorators/auth.decorators';
import { ApiZodBody, ApiZodQuery, zod } from '../../common/validation/zod';
import { CommissionsService } from './commissions.service';

const rulesQuery = z.object({ staff_id: z.uuid().optional(), active: z.enum(['true', 'false']).optional() });
const payoutsQuery = z.object({ staff_id: z.uuid().optional() });

@ApiTags('commissions')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Salon-Id', required: true })
@Controller()
export class CommissionsController {
  constructor(private readonly svc: CommissionsService) {}

  @RequirePermissions(PERMISSIONS.COMMISSIONS_READ) @Get('commissions/summary') @ApiZodQuery(commissionQuery)
  @ApiOperation({ summary: 'Per-barber earned, reversed, paid out and unpaid commission for a period' })
  summary(@Tenant() c: TenantContext, @Query(zod(commissionQuery)) q: CommissionQuery) {
    return this.svc.summary(c, q);
  }

  @RequirePermissions(PERMISSIONS.COMMISSIONS_READ) @Get('commission-rules') @ApiZodQuery(rulesQuery)
  rules(@Tenant() c: TenantContext, @Query(zod(rulesQuery)) q: z.infer<typeof rulesQuery>) {
    return this.svc.listRules(c, { staff_id: q.staff_id, active: q.active === undefined ? undefined : q.active === 'true' });
  }

  @RequirePermissions(PERMISSIONS.COMMISSIONS_MANAGE) @Post('commission-rules')
  @ApiOperation({ summary: 'Create a rule (barber+service, barber, service or salon default)' }) @ApiZodBody(createCommissionRuleSchema)
  createRule(@Tenant() c: TenantContext, @Body(zod(createCommissionRuleSchema)) b: CreateCommissionRuleInput, @ReqMeta() m: RequestMeta) {
    return this.svc.createRule(c, b, m);
  }

  @RequirePermissions(PERMISSIONS.COMMISSIONS_MANAGE) @Patch('commission-rules/:id') @ApiOperation({ summary: 'End or deactivate a rule' }) @ApiZodBody(endCommissionRuleSchema)
  updateRule(@Tenant() c: TenantContext, @Param('id', ParseUUIDPipe) id: string, @Body(zod(endCommissionRuleSchema)) b: EndCommissionRuleInput, @ReqMeta() m: RequestMeta) {
    return this.svc.updateRule(c, id, b, m);
  }

  @RequireAnyPermission(PERMISSIONS.COMMISSIONS_READ, PERMISSIONS.COMMISSIONS_READ_OWN) @Get('staff/:id/commissions') @ApiZodQuery(commissionQuery)
  staffCommissions(@Tenant() c: TenantContext, @Param('id', ParseUUIDPipe) id: string, @Query(zod(commissionQuery)) q: CommissionQuery) {
    return this.svc.staffCommissions(c, id, q);
  }

  @RequireAnyPermission(PERMISSIONS.COMMISSIONS_READ, PERMISSIONS.COMMISSIONS_READ_OWN) @Get('commission-payouts') @ApiZodQuery(payoutsQuery)
  payouts(@Tenant() c: TenantContext, @Query(zod(payoutsQuery)) q: z.infer<typeof payoutsQuery>) {
    return this.svc.listPayouts(c, q.staff_id);
  }

  @RequirePermissions(PERMISSIONS.COMMISSIONS_PAYOUT) @Post('commission-payouts') @ApiOperation({ summary: 'Settle all unpaid commission of a barber for a period' }) @ApiZodBody(createPayoutSchema)
  createPayout(@Tenant() c: TenantContext, @Body(zod(createPayoutSchema)) b: CreatePayoutInput, @ReqMeta() m: RequestMeta) {
    return this.svc.createPayout(c, b, m);
  }

  @RequirePermissions(PERMISSIONS.COMMISSIONS_PAYOUT) @Post('commission-payouts/:id/void') @HttpCode(200) @ApiZodBody(voidSchema)
  voidPayout(@Tenant() c: TenantContext, @Param('id', ParseUUIDPipe) id: string, @Body(zod(voidSchema)) b: VoidInput, @ReqMeta() m: RequestMeta) {
    return this.svc.voidPayout(c, id, b.reason, m);
  }
}
