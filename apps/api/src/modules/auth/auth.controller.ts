import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import {
  LoginInput, RefreshInput, ResetPasswordInput, SendOtpInput, VerifyOtpInput,
  loginSchema, refreshSchema, resetPasswordSchema, sendOtpSchema, verifyOtpSchema,
} from '@barber/validation';
import { RequestMeta, UserPrincipal } from '../../common/auth-context';
import { CurrentUser, NoTenant, Public, ReqMeta } from '../../common/decorators/auth.decorators';
import { ApiZodBody, zod } from '../../common/validation/zod';
import { AuthService } from './auth.service';

const AUTH_LIMIT = { default: { limit: 10, ttl: 60_000 } };

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Throttle(AUTH_LIMIT)
  @Post('send-otp')
  @HttpCode(200)
  @ApiOperation({ summary: 'Send an OTP by SMS (register, login, reset_password, verify_phone)' })
  @ApiZodBody(sendOtpSchema)
  sendOtp(@Body(zod(sendOtpSchema)) body: SendOtpInput, @ReqMeta() meta: RequestMeta) {
    return this.auth.sendOtp(body, meta);
  }

  @Public()
  @Throttle(AUTH_LIMIT)
  @Post('verify-otp')
  @HttpCode(200)
  @ApiOperation({ summary: 'Verify an OTP. purpose=login returns tokens; register/reset_password return a phone verification token' })
  @ApiZodBody(verifyOtpSchema)
  verifyOtp(@Body(zod(verifyOtpSchema)) body: VerifyOtpInput, @ReqMeta() meta: RequestMeta) {
    return this.auth.verifyOtp(body, meta);
  }

  @Public()
  @Throttle(AUTH_LIMIT)
  @Post('login')
  @HttpCode(200)
  @ApiOperation({ summary: 'Login with phone and password' })
  @ApiZodBody(loginSchema)
  login(@Body(zod(loginSchema)) body: LoginInput, @ReqMeta() meta: RequestMeta) {
    return this.auth.login(body, meta);
  }

  @Public()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('refresh')
  @HttpCode(200)
  @ApiOperation({ summary: 'Rotate the refresh token and get a new access token' })
  @ApiZodBody(refreshSchema)
  refresh(@Body(zod(refreshSchema)) body: RefreshInput, @ReqMeta() meta: RequestMeta) {
    return this.auth.refresh(body.refresh_token, meta);
  }

  @Public()
  @Throttle(AUTH_LIMIT)
  @Post('reset-password')
  @HttpCode(200)
  @ApiOperation({ summary: 'Reset password using a reset_password phone verification token' })
  @ApiZodBody(resetPasswordSchema)
  resetPassword(@Body(zod(resetPasswordSchema)) body: ResetPasswordInput) {
    return this.auth.resetPassword(body);
  }

  @NoTenant()
  @ApiBearerAuth()
  @Post('logout')
  @HttpCode(200)
  @ApiOperation({ summary: 'Revoke the current session (and its refresh token family)' })
  logout(@CurrentUser() user: UserPrincipal) {
    return this.auth.logout(user);
  }

  @NoTenant()
  @ApiBearerAuth()
  @Get('me')
  @ApiOperation({ summary: 'Current user and salon memberships' })
  me(@CurrentUser() user: UserPrincipal) {
    return this.auth.me(user);
  }
}
