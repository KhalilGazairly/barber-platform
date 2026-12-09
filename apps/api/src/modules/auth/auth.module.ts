import { Global, Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { AccessGuard } from './access.guard';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { OtpService } from './otp.service';
import { PasswordService } from './password.service';
import { TenantResolver } from './tenant-resolver.service';
import { TokenService } from './token.service';

@Global()
@Module({
  imports: [JwtModule.register({})],
  controllers: [AuthController],
  providers: [AuthService, OtpService, PasswordService, TokenService, TenantResolver, AccessGuard],
  exports: [AuthService, OtpService, PasswordService, TokenService, TenantResolver, AccessGuard],
})
export class AuthModule {}
