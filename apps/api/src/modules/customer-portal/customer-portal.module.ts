import { Module } from '@nestjs/common';
import { AppointmentsModule } from '../appointments/appointments.module';
import { CustomerPortalController, PublicSalonsController } from './customer-portal.controller';
import { CustomerPortalService } from './customer-portal.service';

@Module({ imports: [AppointmentsModule], controllers: [PublicSalonsController, CustomerPortalController], providers: [CustomerPortalService] })
export class CustomerPortalModule {}
