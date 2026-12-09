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
import { MediaModule } from './modules/media/media.module';
import { StorageModule } from './modules/storage/storage.module';
import { PlatformAdminModule } from './modules/platform-admin/platform-admin.module';
import { SaasModule } from './modules/saas/saas.module';
import { SalonsModule } from './modules/salons/salons.module';
import { AppointmentsModule } from './modules/appointments/appointments.module';
import { CustomerPortalModule } from './modules/customer-portal/customer-portal.module';
import { QueueModule } from './modules/queue/queue.module';
import { PosModule } from './modules/pos/pos.module';
import { CommissionsModule } from './modules/commissions/commissions.module';
import { LoyaltyModule } from './modules/loyalty/loyalty.module';
import { MarketingModule } from './modules/marketing/marketing.module';
import { ReportsModule } from './modules/reports/reports.module';
import { JobsModule } from './modules/jobs/jobs.module';
import { CustomersModule } from './modules/customers/customers.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { SchedulingModule } from './modules/scheduling/scheduling.module';
import { ServicesModule } from './modules/services/services.module';
import { StaffModule } from './modules/staff/staff.module';

@Module({
  imports: [
    ThrottlerModule.forRoot({
      throttlers: [{ name: 'default', ttl: 60_000, limit: 300 }],
      skipIf: () => process.env.THROTTLE_DISABLED === 'true',
    }),
    ConfigModule,
    DatabaseModule,
    MessagingModule,
    StorageModule,
    MediaModule,
    AuditModule,
    AuthModule,
    SaasModule,
    SalonsModule,
    BranchesModule,
    PlatformAdminModule,
    NotificationsModule,
    SchedulingModule,
    StaffModule,
    ServicesModule,
    CustomersModule,
    AppointmentsModule,
    CustomerPortalModule,
    QueueModule,
    CommissionsModule,
    LoyaltyModule,
    PosModule,
    MarketingModule,
    ReportsModule,
    JobsModule,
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
