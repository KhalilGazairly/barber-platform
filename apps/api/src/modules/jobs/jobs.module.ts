import { Module } from '@nestjs/common';
import { MarketingModule } from '../marketing/marketing.module';
import { SaasModule } from '../saas/saas.module';
import { JobsScheduler } from './jobs.scheduler';
import { JobsService } from './jobs.service';

@Module({ imports: [MarketingModule, SaasModule], providers: [JobsService, JobsScheduler], exports: [JobsService] })
export class JobsModule {}
