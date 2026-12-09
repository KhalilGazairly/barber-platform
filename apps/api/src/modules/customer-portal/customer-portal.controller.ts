import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import {
  AppointmentActionInput, AvailabilityQuery, CustomerBookingInput, CustomerRefreshInput, CustomerSendOtpInput,
  CustomerVerifyOtpInput, DirectoryQuery, RegisterDeviceInput, RescheduleAppointmentInput, SetConsentsInput,
  UpdateCustomerProfileInput, appointmentActionSchema, availabilityQuery, customerBookingSchema, customerRefreshSchema,
  customerSendOtpSchema, customerVerifyOtpSchema, directoryQuery, registerDeviceSchema, rescheduleAppointmentSchema,
  setConsentsSchema, updateCustomerProfileSchema,
} from '@barber/validation';
import { z } from 'zod';
import { AppRequest, CustomerContext, RequestMeta } from '../../common/auth-context';
import { CurrentCustomer, CustomerRoute, Public, ReqMeta } from '../../common/decorators/auth.decorators';
import { ApiZodBody, ApiZodQuery, zod } from '../../common/validation/zod';
import { CustomerPortalService } from './customer-portal.service';
import { Req } from '@nestjs/common';

const branchQuery = z.object({ branch_id: z.uuid().optional() });
const scopeQuery = z.object({ scope: z.enum(['upcoming', 'past']).default('upcoming') });

@ApiTags('public')
@Controller('public/salons')
export class PublicSalonsController {
  constructor(private readonly svc: CustomerPortalService) {}

  @Public() @Get() @ApiZodQuery(directoryQuery)
  @ApiOperation({ summary: 'Salon directory (active, listed, subscribed salons)' })
  directory(@Query(zod(directoryQuery)) q: DirectoryQuery) {
    return this.svc.directory(q);
  }

  @Public() @Get(':id')
  profile(@Param('id', ParseUUIDPipe) id: string) {
    return this.svc.salonProfile(id);
  }

  @Public() @Get(':id/services') @ApiZodQuery(branchQuery)
  services(@Param('id', ParseUUIDPipe) id: string, @Query(zod(branchQuery)) q: z.infer<typeof branchQuery>) {
    return this.svc.services(id, q.branch_id);
  }

  @Public() @Get(':id/staff') @ApiZodQuery(branchQuery)
  staff(@Param('id', ParseUUIDPipe) id: string, @Query(zod(branchQuery)) q: z.infer<typeof branchQuery>) {
    return this.svc.staff(id, q.branch_id);
  }

  @Public() @Get(':id/availability') @ApiZodQuery(availabilityQuery as never)
  availability(@Param('id', ParseUUIDPipe) id: string, @Query(zod(availabilityQuery)) q: AvailabilityQuery) {
    return this.svc.publicAvailability(id, q);
  }
}

@ApiTags('customer')
@Controller('customer')
export class CustomerPortalController {
  constructor(private readonly svc: CustomerPortalService) {}

  @Public() @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('auth/send-otp') @HttpCode(200) @ApiZodBody(customerSendOtpSchema)
  sendOtp(@Body(zod(customerSendOtpSchema)) body: CustomerSendOtpInput, @ReqMeta() meta: RequestMeta) {
    return this.svc.sendOtp(body, meta);
  }

  @Public() @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('auth/verify-otp') @HttpCode(200) @ApiZodBody(customerVerifyOtpSchema)
  @ApiOperation({ summary: 'Login/register as a customer of ONE salon; returns salon-bound tokens' })
  verifyOtp(@Body(zod(customerVerifyOtpSchema)) body: CustomerVerifyOtpInput, @ReqMeta() meta: RequestMeta) {
    return this.svc.verifyOtp(body, meta);
  }

  @Public() @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('auth/refresh') @HttpCode(200) @ApiZodBody(customerRefreshSchema)
  refresh(@Body(zod(customerRefreshSchema)) body: CustomerRefreshInput, @ReqMeta() meta: RequestMeta) {
    return this.svc.refresh(body.salon_id, body.refresh_token, meta);
  }

  @CustomerRoute() @ApiBearerAuth() @Post('auth/logout') @HttpCode(200)
  logout(@CurrentCustomer() c: CustomerContext, @Req() req: AppRequest) {
    return this.svc.logout(c, req.principal?.kind === 'customer' ? req.principal.sessionId : '');
  }

  @CustomerRoute() @ApiBearerAuth() @Get('me')
  me(@CurrentCustomer() c: CustomerContext) {
    return this.svc.me(c);
  }

  @CustomerRoute() @ApiBearerAuth() @Patch('me') @ApiZodBody(updateCustomerProfileSchema)
  updateMe(@CurrentCustomer() c: CustomerContext, @Body(zod(updateCustomerProfileSchema)) body: UpdateCustomerProfileInput) {
    return this.svc.updateMe(c, body);
  }

  @CustomerRoute() @ApiBearerAuth() @Put('me/consents') @ApiZodBody(setConsentsSchema)
  consents(@CurrentCustomer() c: CustomerContext, @Body(zod(setConsentsSchema)) body: SetConsentsInput) {
    return this.svc.setConsents(c, body);
  }

  @CustomerRoute() @ApiBearerAuth() @Post('devices') @ApiZodBody(registerDeviceSchema)
  device(@CurrentCustomer() c: CustomerContext, @Body(zod(registerDeviceSchema)) body: RegisterDeviceInput) {
    return this.svc.registerDevice(c, body);
  }

  @CustomerRoute() @ApiBearerAuth() @Get('notifications')
  notifications(@CurrentCustomer() c: CustomerContext) {
    return this.svc.notificationsList(c);
  }

  @CustomerRoute() @ApiBearerAuth() @Get('loyalty')
  loyalty(@CurrentCustomer() c: CustomerContext) {
    return this.svc.loyalty(c);
  }

  @CustomerRoute() @ApiBearerAuth() @Get('availability') @ApiZodQuery(availabilityQuery as never)
  availability(@CurrentCustomer() c: CustomerContext, @Query(zod(availabilityQuery)) q: AvailabilityQuery) {
    return this.svc.publicAvailability(c.salonId, q, c.customerId);
  }

  @CustomerRoute() @ApiBearerAuth() @Get('appointments') @ApiZodQuery(scopeQuery)
  appointments(@CurrentCustomer() c: CustomerContext, @Query(zod(scopeQuery)) q: z.infer<typeof scopeQuery>) {
    return this.svc.myAppointments(c, q.scope);
  }

  @CustomerRoute() @ApiBearerAuth() @Post('appointments') @ApiZodBody(customerBookingSchema)
  book(@CurrentCustomer() c: CustomerContext, @Body(zod(customerBookingSchema)) body: CustomerBookingInput) {
    return this.svc.book(c, body);
  }

  @CustomerRoute() @ApiBearerAuth() @Get('appointments/:id')
  get(@CurrentCustomer() c: CustomerContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.getMine(c, id);
  }

  @CustomerRoute() @ApiBearerAuth() @Patch('appointments/:id') @ApiZodBody(rescheduleAppointmentSchema)
  reschedule(@CurrentCustomer() c: CustomerContext, @Param('id', ParseUUIDPipe) id: string, @Body(zod(rescheduleAppointmentSchema)) body: RescheduleAppointmentInput) {
    return this.svc.rescheduleMine(c, id, body);
  }

  @CustomerRoute() @ApiBearerAuth() @Post('appointments/:id/cancel') @HttpCode(200) @ApiZodBody(appointmentActionSchema)
  cancel(@CurrentCustomer() c: CustomerContext, @Param('id', ParseUUIDPipe) id: string, @Body(zod(appointmentActionSchema)) body: AppointmentActionInput) {
    return this.svc.cancelMine(c, id, body.reason);
  }
}
