import { Body, Controller, Get, Inject, Post, Sse } from '@nestjs/common';
import { Observable } from 'rxjs';
import { requireTenantId } from '@replymate/database';
import { sendWhatsAppMessageInputSchema, SendWhatsAppMessageInput } from '@replymate/shared';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { WhatsAppEventsService } from './whatsapp-events.service';
import { WhatsAppService } from './whatsapp.service';

@Controller('whatsapp')
export class WhatsAppController {
  constructor(
    @Inject(WhatsAppService) private readonly whatsappService: WhatsAppService,
    @Inject(WhatsAppEventsService) private readonly eventsService: WhatsAppEventsService,
  ) {}

  @Roles('CLIENT_OWNER', 'CLIENT_AGENT')
  @Get('session')
  getSession() {
    return this.whatsappService.getSessionStatus();
  }

  @Roles('CLIENT_OWNER')
  @Post('connect')
  connect(@CurrentUser() actor: AuthenticatedUser) {
    return this.whatsappService.connect(actor);
  }

  @Roles('CLIENT_OWNER')
  @Post('logout')
  logout(@CurrentUser() actor: AuthenticatedUser) {
    return this.whatsappService.logout(actor);
  }

  @Roles('CLIENT_OWNER', 'CLIENT_AGENT')
  @Sse('events')
  streamEvents(): Observable<{ type?: string; data: unknown }> {
    const tenantId = requireTenantId();
    return this.eventsService.streamForTenant(tenantId);
  }

  @Roles('CLIENT_OWNER', 'CLIENT_AGENT')
  @Post('messages')
  sendMessage(
    @CurrentUser() actor: AuthenticatedUser,
    @Body(new ZodValidationPipe(sendWhatsAppMessageInputSchema)) body: SendWhatsAppMessageInput,
  ) {
    return this.whatsappService.sendReply(actor, body);
  }
}
