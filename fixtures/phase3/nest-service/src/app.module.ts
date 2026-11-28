import { Module } from '@nestjs/common';
import { PaymentsController } from './payments.controller';
import { HealthController } from './health.controller';

@Module({ controllers: [PaymentsController, HealthController] })
export class AppModule {}
