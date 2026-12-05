import { Module } from '@nestjs/common';
import { UsageModule } from '../usage/usage.module';
import { InboxController } from './inbox.controller';
import { InboxEventsService } from './inbox-events.service';
import { InboxService } from './inbox.service';

@Module({
  imports: [UsageModule],
  controllers: [InboxController],
  providers: [InboxService, InboxEventsService],
  exports: [InboxService],
})
export class InboxModule {}
