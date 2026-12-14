import { Module } from '@nestjs/common';
import { CreditsModule } from '../credits/credits.module';
import { PaymentsModule } from '../payments/payments.module';
import { AppointmentExpiryService } from './appointment-expiry.service';
import { SchedulingController } from './scheduling.controller';
import { SchedulingService } from './scheduling.service';

@Module({
  imports: [CreditsModule, PaymentsModule],
  controllers: [SchedulingController],
  providers: [SchedulingService, AppointmentExpiryService],
  exports: [SchedulingService],
})
export class SchedulingModule {}
