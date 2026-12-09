import { Module } from '@nestjs/common';
import { SalonsModule } from '../salons/salons.module';
import { StaffAccountService } from './staff-account.service';
import { StaffController } from './staff.controller';
import { StaffService } from './staff.service';

@Module({ imports: [SalonsModule], controllers: [StaffController], providers: [StaffService, StaffAccountService], exports: [StaffService] })
export class StaffModule {}
