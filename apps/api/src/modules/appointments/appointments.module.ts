import { Module } from '@nestjs/common';
import { AppointmentsController } from './appointments.controller';
import { AppointmentsService } from './appointments.service';
import { BookingEngine } from './booking.engine';

@Module({ controllers: [AppointmentsController], providers: [AppointmentsService, BookingEngine], exports: [AppointmentsService, BookingEngine] })
export class AppointmentsModule {}
