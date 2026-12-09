import { Global, Module } from '@nestjs/common';
import { PlanLimitsService } from './plan-limits.service';
import { RegistrationService } from './registration.service';
import { PlatformController, RegisterController } from './saas.controller';
import { SubscriptionService } from './subscription.service';

@Global()
@Module({
  controllers: [RegisterController, PlatformController],
  providers: [RegistrationService, SubscriptionService, PlanLimitsService],
  exports: [RegistrationService, SubscriptionService, PlanLimitsService],
})
export class SaasModule {}
