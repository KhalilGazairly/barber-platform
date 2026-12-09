import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS } from '@barber/shared-types';
import {
  AppointmentActionInput, AppointmentListQuery, AvailabilityQuery, CreateAppointmentInput, RescheduleAppointmentInput,
  appointmentActionSchema, appointmentListQuery, availabilityQuery, createAppointmentSchema, rescheduleAppointmentSchema,
} from '@barber/validation';
import { RequestMeta, TenantContext } from '../../common/auth-context';
import { ReqMeta, RequireActiveSubscription, RequireAnyPermission, RequirePermissions, Tenant } from '../../common/decorators/auth.decorators';
import { ApiZodBody, ApiZodQuery, zod } from '../../common/validation/zod';
import { AppointmentsService, Transition } from './appointments.service';

@ApiTags('appointments')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Salon-Id', required: true })
@Controller('appointments')
export class AppointmentsController {
  constructor(private readonly svc: AppointmentsService) {}

  @RequireAnyPermission(PERMISSIONS.APPOINTMENTS_READ, PERMISSIONS.APPOINTMENTS_MANAGE)
  @Get('availability')
  @ApiOperation({ summary: 'Free slots for a branch, date and services (optionally one barber)' })
  @ApiZodQuery(availabilityQuery as never)
  availability(@Tenant() ctx: TenantContext, @Query(zod(availabilityQuery)) q: AvailabilityQuery) {
    return this.svc.availability(ctx, q);
  }

  @RequireAnyPermission(PERMISSIONS.APPOINTMENTS_READ, PERMISSIONS.APPOINTMENTS_READ_OWN)
  @Get()
  @ApiZodQuery(appointmentListQuery as never)
  list(@Tenant() ctx: TenantContext, @Query(zod(appointmentListQuery)) q: AppointmentListQuery) {
    return this.svc.list(ctx, q);
  }

  @RequirePermissions(PERMISSIONS.APPOINTMENTS_MANAGE)
  @RequireActiveSubscription()
  @Post()
  @ApiZodBody(createAppointmentSchema)
  create(@Tenant() ctx: TenantContext, @Body(zod(createAppointmentSchema)) body: CreateAppointmentInput, @ReqMeta() meta: RequestMeta) {
    return this.svc.create(ctx, body, meta);
  }

  @RequireAnyPermission(PERMISSIONS.APPOINTMENTS_READ, PERMISSIONS.APPOINTMENTS_READ_OWN)
  @Get(':id')
  get(@Tenant() ctx: TenantContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.get(ctx, id);
  }

  @RequirePermissions(PERMISSIONS.APPOINTMENTS_MANAGE)
  @Patch(':id')
  @ApiOperation({ summary: 'Reschedule / reassign / edit notes' })
  @ApiZodBody(rescheduleAppointmentSchema)
  update(@Tenant() ctx: TenantContext, @Param('id', ParseUUIDPipe) id: string, @Body(zod(rescheduleAppointmentSchema)) body: RescheduleAppointmentInput, @ReqMeta() meta: RequestMeta) {
    return this.svc.reschedule(ctx, id, body, meta);
  }

  private act(ctx: TenantContext, id: string, action: Transition, body: AppointmentActionInput, meta: RequestMeta) {
    return this.svc.transition(ctx, id, action, body.reason, meta);
  }

  @RequirePermissions(PERMISSIONS.APPOINTMENTS_MANAGE)
  @Post(':id/confirm') @HttpCode(200) @ApiZodBody(appointmentActionSchema)
  confirm(@Tenant() c: TenantContext, @Param('id', ParseUUIDPipe) id: string, @Body(zod(appointmentActionSchema)) b: AppointmentActionInput, @ReqMeta() m: RequestMeta) {
    return this.act(c, id, 'confirm', b, m);
  }

  @RequirePermissions(PERMISSIONS.APPOINTMENTS_SERVE)
  @Post(':id/check-in') @HttpCode(200) @ApiZodBody(appointmentActionSchema)
  checkIn(@Tenant() c: TenantContext, @Param('id', ParseUUIDPipe) id: string, @Body(zod(appointmentActionSchema)) b: AppointmentActionInput, @ReqMeta() m: RequestMeta) {
    return this.act(c, id, 'check_in', b, m);
  }

  @RequirePermissions(PERMISSIONS.APPOINTMENTS_SERVE)
  @Post(':id/start') @HttpCode(200) @ApiZodBody(appointmentActionSchema)
  start(@Tenant() c: TenantContext, @Param('id', ParseUUIDPipe) id: string, @Body(zod(appointmentActionSchema)) b: AppointmentActionInput, @ReqMeta() m: RequestMeta) {
    return this.act(c, id, 'start', b, m);
  }

  @RequirePermissions(PERMISSIONS.APPOINTMENTS_SERVE)
  @Post(':id/complete') @HttpCode(200) @ApiZodBody(appointmentActionSchema)
  complete(@Tenant() c: TenantContext, @Param('id', ParseUUIDPipe) id: string, @Body(zod(appointmentActionSchema)) b: AppointmentActionInput, @ReqMeta() m: RequestMeta) {
    return this.act(c, id, 'complete', b, m);
  }

  @RequirePermissions(PERMISSIONS.APPOINTMENTS_MANAGE)
  @Post(':id/cancel') @HttpCode(200) @ApiZodBody(appointmentActionSchema)
  cancel(@Tenant() c: TenantContext, @Param('id', ParseUUIDPipe) id: string, @Body(zod(appointmentActionSchema)) b: AppointmentActionInput, @ReqMeta() m: RequestMeta) {
    return this.act(c, id, 'cancel', b, m);
  }

  @RequirePermissions(PERMISSIONS.APPOINTMENTS_SERVE)
  @Post(':id/no-show') @HttpCode(200) @ApiZodBody(appointmentActionSchema)
  noShow(@Tenant() c: TenantContext, @Param('id', ParseUUIDPipe) id: string, @Body(zod(appointmentActionSchema)) b: AppointmentActionInput, @ReqMeta() m: RequestMeta) {
    return this.act(c, id, 'no_show', b, m);
  }
}
