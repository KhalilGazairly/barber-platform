import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS } from '@barber/shared-types';
import {
  CreateSalonInput, InviteMemberInput, UpdateMemberInput, UpdateSalonInput, UpdateSalonSettingsInput,
  createSalonSchema, inviteMemberSchema, updateMemberSchema, updateSalonSchema, updateSalonSettingsSchema,
} from '@barber/validation';
import { RequestMeta, TenantContext, UserPrincipal } from '../../common/auth-context';
import { CurrentUser, NoTenant, ReqMeta, RequirePermissions, Tenant } from '../../common/decorators/auth.decorators';
import { ApiZodBody, zod } from '../../common/validation/zod';
import { RegistrationService } from '../saas/registration.service';
import { SalonsService } from './salons.service';

@ApiTags('salons')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Salon-Id', required: true, description: 'Salon to act in (membership is verified)' })
@Controller('salons')
export class SalonsController {
  constructor(private readonly salons: SalonsService, private readonly registration: RegistrationService) {}

  @NoTenant()
  @Post()
  @ApiOperation({ summary: 'Create an additional salon owned by the current user' })
  @ApiZodBody(createSalonSchema)
  create(@CurrentUser() user: UserPrincipal, @Body(zod(createSalonSchema)) body: CreateSalonInput, @ReqMeta() meta: RequestMeta) {
    return this.registration.createAdditionalSalon(user.userId, body, meta);
  }

  @RequirePermissions(PERMISSIONS.SALON_READ)
  @Get('current')
  current(@Tenant() ctx: TenantContext) {
    return this.salons.current(ctx);
  }

  @RequirePermissions(PERMISSIONS.SALON_UPDATE)
  @Patch('current')
  @ApiZodBody(updateSalonSchema)
  update(@Tenant() ctx: TenantContext, @Body(zod(updateSalonSchema)) body: UpdateSalonInput, @ReqMeta() meta: RequestMeta) {
    return this.salons.update(ctx, body, meta);
  }

  @RequirePermissions(PERMISSIONS.SETTINGS_READ)
  @Get('current/settings')
  settings(@Tenant() ctx: TenantContext) {
    return this.salons.settings(ctx);
  }

  @RequirePermissions(PERMISSIONS.SETTINGS_UPDATE)
  @Patch('current/settings')
  @ApiZodBody(updateSalonSettingsSchema)
  updateSettings(@Tenant() ctx: TenantContext, @Body(zod(updateSalonSettingsSchema)) body: UpdateSalonSettingsInput, @ReqMeta() meta: RequestMeta) {
    return this.salons.updateSettings(ctx, body, meta);
  }

  @RequirePermissions(PERMISSIONS.MEMBERS_MANAGE)
  @Get('current/members')
  members(@Tenant() ctx: TenantContext) {
    return this.salons.members(ctx);
  }

  @RequirePermissions(PERMISSIONS.MEMBERS_MANAGE)
  @Post('current/members')
  @ApiOperation({ summary: 'Add a member (manager, receptionist, barber) by phone' })
  @ApiZodBody(inviteMemberSchema)
  invite(@Tenant() ctx: TenantContext, @Body(zod(inviteMemberSchema)) body: InviteMemberInput, @ReqMeta() meta: RequestMeta) {
    return this.salons.invite(ctx, body, meta);
  }

  @RequirePermissions(PERMISSIONS.MEMBERS_MANAGE)
  @Patch('current/members/:id')
  @ApiZodBody(updateMemberSchema)
  updateMember(@Tenant() ctx: TenantContext, @Param('id', ParseUUIDPipe) id: string, @Body(zod(updateMemberSchema)) body: UpdateMemberInput, @ReqMeta() meta: RequestMeta) {
    return this.salons.updateMember(ctx, id, body, meta);
  }
}
