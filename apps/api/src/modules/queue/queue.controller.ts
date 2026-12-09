import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS } from '@barber/shared-types';
import {
  AssignQueueEntryInput, CurrentQueueQuery, CustomerJoinQueueInput, JoinQueueInput, QueueActionInput, UpdateQueueInput,
  assignQueueEntrySchema, currentQueueQuery, customerJoinQueueSchema, joinQueueSchema, queueActionSchema, updateQueueSchema,
} from '@barber/validation';
import { CustomerContext, RequestMeta, TenantContext } from '../../common/auth-context';
import {
  CurrentCustomer, CustomerRoute, ReqMeta, RequireActiveSubscription, RequireAnyPermission, RequirePermissions, Tenant,
} from '../../common/decorators/auth.decorators';
import { ApiZodBody, ApiZodQuery, zod } from '../../common/validation/zod';
import { QueueAction, QueueService } from './queue.service';

@ApiTags('queue')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Salon-Id', required: true })
@Controller('queues')
export class QueueController {
  constructor(private readonly svc: QueueService) {}

  @RequirePermissions(PERMISSIONS.QUEUE_READ)
  @Get('current')
  @ApiOperation({ summary: "Today's queue of a branch with active entries" })
  @ApiZodQuery(currentQueueQuery)
  current(@Tenant() ctx: TenantContext, @Query(zod(currentQueueQuery)) q: CurrentQueueQuery) {
    return this.svc.current(ctx, q.branch_id);
  }

  @RequirePermissions(PERMISSIONS.QUEUE_MANAGE)
  @Patch(':id')
  @ApiOperation({ summary: 'Open / pause / close the queue or change its assignment mode' })
  @ApiZodBody(updateQueueSchema)
  update(@Tenant() ctx: TenantContext, @Param('id', ParseUUIDPipe) id: string, @Body(zod(updateQueueSchema)) body: UpdateQueueInput, @ReqMeta() meta: RequestMeta) {
    return this.svc.update(ctx, id, body, meta);
  }

  @RequirePermissions(PERMISSIONS.QUEUE_MANAGE)
  @RequireActiveSubscription()
  @Post('entries')
  @ApiOperation({ summary: 'Add a walk-in (existing customer or guest) — customer choice or automatic assignment' })
  @ApiZodBody(joinQueueSchema)
  join(@Tenant() ctx: TenantContext, @Body(zod(joinQueueSchema)) body: JoinQueueInput, @ReqMeta() meta: RequestMeta) {
    return this.svc.joinByStaff(ctx, body, meta);
  }

  @RequirePermissions(PERMISSIONS.QUEUE_READ)
  @Get('entries/:id')
  get(@Tenant() ctx: TenantContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.getEntry(ctx, id);
  }

  @RequirePermissions(PERMISSIONS.QUEUE_MANAGE)
  @Post('entries/:id/assign')
  @HttpCode(200)
  @ApiZodBody(assignQueueEntrySchema)
  assign(@Tenant() ctx: TenantContext, @Param('id', ParseUUIDPipe) id: string, @Body(zod(assignQueueEntrySchema)) body: AssignQueueEntryInput, @ReqMeta() meta: RequestMeta) {
    return this.svc.assign(ctx, id, body.staff_id, meta);
  }

  private act(ctx: TenantContext, id: string, action: QueueAction, body: QueueActionInput, meta: RequestMeta) {
    return this.svc.transition(ctx, id, action, body.reason, meta);
  }

  @RequireAnyPermission(PERMISSIONS.QUEUE_MANAGE, PERMISSIONS.QUEUE_SERVE) @Post('entries/:id/call') @HttpCode(200) @ApiZodBody(queueActionSchema)
  call(@Tenant() c: TenantContext, @Param('id', ParseUUIDPipe) id: string, @Body(zod(queueActionSchema)) b: QueueActionInput, @ReqMeta() m: RequestMeta) {
    return this.act(c, id, 'call', b, m);
  }

  @RequireAnyPermission(PERMISSIONS.QUEUE_MANAGE, PERMISSIONS.QUEUE_SERVE) @Post('entries/:id/start') @HttpCode(200) @ApiZodBody(queueActionSchema)
  start(@Tenant() c: TenantContext, @Param('id', ParseUUIDPipe) id: string, @Body(zod(queueActionSchema)) b: QueueActionInput, @ReqMeta() m: RequestMeta) {
    return this.act(c, id, 'start', b, m);
  }

  @RequireAnyPermission(PERMISSIONS.QUEUE_MANAGE, PERMISSIONS.QUEUE_SERVE) @Post('entries/:id/complete') @HttpCode(200) @ApiZodBody(queueActionSchema)
  complete(@Tenant() c: TenantContext, @Param('id', ParseUUIDPipe) id: string, @Body(zod(queueActionSchema)) b: QueueActionInput, @ReqMeta() m: RequestMeta) {
    return this.act(c, id, 'complete', b, m);
  }

  @RequireAnyPermission(PERMISSIONS.QUEUE_MANAGE, PERMISSIONS.QUEUE_SERVE) @Post('entries/:id/skip') @HttpCode(200) @ApiZodBody(queueActionSchema)
  skip(@Tenant() c: TenantContext, @Param('id', ParseUUIDPipe) id: string, @Body(zod(queueActionSchema)) b: QueueActionInput, @ReqMeta() m: RequestMeta) {
    return this.act(c, id, 'skip', b, m);
  }

  @RequirePermissions(PERMISSIONS.QUEUE_MANAGE) @Post('entries/:id/cancel') @HttpCode(200) @ApiZodBody(queueActionSchema)
  cancel(@Tenant() c: TenantContext, @Param('id', ParseUUIDPipe) id: string, @Body(zod(queueActionSchema)) b: QueueActionInput, @ReqMeta() m: RequestMeta) {
    return this.act(c, id, 'cancel', b, m);
  }
}

@ApiTags('customer-app')
@ApiBearerAuth()
@Controller('customer/queue')
export class CustomerQueueController {
  constructor(private readonly svc: QueueService) {}

  @CustomerRoute() @Post() @ApiOperation({ summary: 'Join the walk-in queue of a branch' }) @ApiZodBody(customerJoinQueueSchema)
  join(@CurrentCustomer() c: CustomerContext, @Body(zod(customerJoinQueueSchema)) body: CustomerJoinQueueInput) {
    return this.svc.joinByCustomer(c, body);
  }

  @CustomerRoute() @Get() @ApiOperation({ summary: 'My active queue entries with position and ETA' })
  active(@CurrentCustomer() c: CustomerContext) {
    return this.svc.customerActive(c);
  }

  @CustomerRoute() @Get(':id')
  get(@CurrentCustomer() c: CustomerContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.customerGet(c, id);
  }

  @CustomerRoute() @Post(':id/cancel') @HttpCode(200)
  cancel(@CurrentCustomer() c: CustomerContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.customerCancel(c, id);
  }
}
