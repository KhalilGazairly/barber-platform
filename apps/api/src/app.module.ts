import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { ConfigModule } from './config/config.module';
import { AllExceptionsFilter } from './common/http/exception.filter';
import { ResponseEnvelopeInterceptor } from './common/http/response.interceptor';
import { DatabaseModule } from './database/database.module';
import { AccessGuard } from './modules/auth/access.guard';
import { AuditModule } from './modules/audit/audit.module';
import { AuthModule } from './modules/auth/auth.module';
import { BranchesModule } from './modules/branches/branches.module';
import { HealthController } from './health.controller';
import { MessagingModule } from './modules/messaging/messaging.module';
import { PlatformAdminModule } from './modules/platform-admin/platform-admin.module';
import { SaasModule } from './modules/saas/saas.module';
import { SalonsModule } from './modules/salons/salons.module';

@Module({
  imports: [
    ThrottlerModule.forRoot({
      throttlers: [{ name: 'default', ttl: 60_000, limit: 300 }],
      skipIf: () => process.env.THROTTLE_DISABLED === 'true',
    }),
    ConfigModule,
    DatabaseModule,
    MessagingModule,
    AuditModule,
    AuthModule,
    SaasModule,
    SalonsModule,
    BranchesModule,
    PlatformAdminModule,
  ],
  controllers: [HealthController],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useExisting: AccessGuard },
    { provide: APP_INTERCEPTOR, useClass: ResponseEnvelopeInterceptor },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
  ],
})
export class AppModule {}
