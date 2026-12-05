import { Module } from '@nestjs/common';
import { UsageModule } from '../usage/usage.module';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';

@Module({
  imports: [UsageModule],
  controllers: [AdminController],
  providers: [AdminService],
})
export class AdminModule {}
