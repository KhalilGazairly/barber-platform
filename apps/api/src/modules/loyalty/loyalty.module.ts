import { Module } from '@nestjs/common';
import { CustomerLoyaltyController, LoyaltyController } from './loyalty.controller';
import { LoyaltyService } from './loyalty.service';
import { MembershipsService } from './memberships.service';

@Module({ controllers: [LoyaltyController, CustomerLoyaltyController], providers: [LoyaltyService, MembershipsService], exports: [LoyaltyService, MembershipsService] })
export class LoyaltyModule {}
