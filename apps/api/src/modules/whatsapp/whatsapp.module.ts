import { Module } from '@nestjs/common';
import { UsageModule } from '../usage/usage.module';
import { WhatsAppController } from './whatsapp.controller';
import { WhatsAppEventsService } from './whatsapp-events.service';
import { WhatsAppService } from './whatsapp.service';

@Module({
  imports: [UsageModule],
  controllers: [WhatsAppController],
  providers: [WhatsAppService, WhatsAppEventsService],
})
export class WhatsAppModule {}
