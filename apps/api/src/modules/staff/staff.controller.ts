import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS } from '@barber/shared-types';
import {
  CreateStaffInput, CreateTimeOffInput, ScheduleQuery, SetStaffServicesInput, SetWorkingHoursInput, StaffListQuery,
  TransferStaffInput, UpdateStaffInput, createStaffSchema, createTimeOffSchema, scheduleQuery, setStaffServicesSchema,
  setWorkingHoursSchema, staffListQuery, transferStaffSchema, updateStaffSchema,
} from '@barber/validation';
import { RequestMeta, TenantContext } from '../../common/auth-context';
import { ReqMeta, RequireActiveSubscription, RequireAnyPermission, RequirePermissions, Tenant } from '../../common/decorators/auth.decorators';
import { ApiZodBody, ApiZodQuery, zod } from '../../common/validation/zod';
import { StaffService } from './staff.service';

@ApiTags('staff')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Salon-Id', required: true })
@Controller('staff')
export class StaffController {
  constructor(private readonly svc: StaffService) {}

  @RequirePermissions(PERMISSIONS.STAFF_READ)
  @Get()
  @ApiZodQuery(staffListQuery)
  list(@Tenant() ctx: TenantContext, @Query(zod(staffListQuery)) q: StaffListQuery) {
    return this.svc.list(ctx, q);
  }

  @RequirePermissions(PERMISSIONS.STAFF_MANAGE)
  @RequireActiveSubscription()
  @Post()
  @ApiZodBody(createStaffSchema)
  create(@Tenant() ctx: TenantContext, @Body(zod(createStaffSchema)) body: CreateStaffInput, @ReqMeta() meta: RequestMeta) {
    return this.svc.create(ctx, body, meta);
  }

  @RequirePermissions(PERMISSIONS.STAFF_READ)
  @Get(':id')
  get(@Tenant() ctx: TenantContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.get(ctx, id);
  }

  @RequirePermissions(PERMISSIONS.STAFF_MANAGE)
  @Patch(':id')
  @ApiZodBody(updateStaffSchema)
  update(@Tenant() ctx: TenantContext, @Param('id', ParseUUIDPipe) id: string, @Body(zod(updateStaffSchema)) body: UpdateStaffInput, @ReqMeta() meta: RequestMeta) {
    return this.svc.update(ctx, id, body, meta);
  }

  @RequirePermissions(PERMISSIONS.STAFF_MANAGE)
  @Post(':id/transfer')
  @ApiZodBody(transferStaffSchema)
  transfer(@Tenant() ctx: TenantContext, @Param('id', ParseUUIDPipe) id: string, @Body(zod(transferStaffSchema)) body: TransferStaffInput, @ReqMeta() meta: RequestMeta) {
    return this.svc.transfer(ctx, id, body, meta);
  }

  @RequireAnyPermission(PERMISSIONS.STAFF_READ, PERMISSIONS.APPOINTMENTS_READ_OWN)
  @Get(':id/schedule')
  @ApiZodQuery(scheduleQuery)
  schedule(@Tenant() ctx: TenantContext, @Param('id', ParseUUIDPipe) id: string, @Query(zod(scheduleQuery)) q: ScheduleQuery) {
    return this.svc.schedule(ctx, id, q);
  }

  @RequirePermissions(PERMISSIONS.STAFF_SCHEDULE_MANAGE)
  @Put(':id/working-hours')
  @ApiZodBody(setWorkingHoursSchema)
  hours(@Tenant() ctx: TenantContext, @Param('id', ParseUUIDPipe) id: string, @Body(zod(setWorkingHoursSchema)) body: SetWorkingHoursInput, @ReqMeta() meta: RequestMeta) {
    return this.svc.setWorkingHours(ctx, id, body.working_hours, meta);
  }

  @RequirePermissions(PERMISSIONS.STAFF_MANAGE)
  @Put(':id/services')
  @ApiZodBody(setStaffServicesSchema)
  services(@Tenant() ctx: TenantContext, @Param('id', ParseUUIDPipe) id: string, @Body(zod(setStaffServicesSchema)) body: SetStaffServicesInput, @ReqMeta() meta: RequestMeta) {
    return this.svc.setServices(ctx, id, body, meta);
  }

  @RequireAnyPermission(PERMISSIONS.STAFF_SCHEDULE_MANAGE, PERMISSIONS.APPOINTMENTS_READ_OWN)
  @Post(':id/time-off')
  @ApiZodBody(createTimeOffSchema)
  timeOff(@Tenant() ctx: TenantContext, @Param('id', ParseUUIDPipe) id: string, @Body(zod(createTimeOffSchema)) body: CreateTimeOffInput, @ReqMeta() meta: RequestMeta) {
    return this.svc.addTimeOff(ctx, id, body, meta);
  }
}
