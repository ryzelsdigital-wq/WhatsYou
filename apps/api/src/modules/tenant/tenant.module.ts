import { Module } from '@nestjs/common';
import { UsageModule } from '../usage/usage.module';
import { TenantController } from './tenant.controller';

@Module({
  imports: [UsageModule],
  controllers: [TenantController],
})
export class TenantModule {}
