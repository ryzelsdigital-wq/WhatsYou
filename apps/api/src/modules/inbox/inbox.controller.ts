import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Sse,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { requireTenantId } from '@replymate/database';
import {
  assignConversationSchema,
  AssignConversationInput,
  closeConversationSchema,
  CloseConversationInput,
  handoffToggleSchema,
  HandoffToggleInput,
  inboxQuerySchema,
  InboxQueryInput,
  sendInboxReplySchema,
  SendInboxReplyInput,
} from '@replymate/shared';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { InboxEventsService } from './inbox-events.service';
import { InboxService } from './inbox.service';

@Controller('inbox')
export class InboxController {
  constructor(
    @Inject(InboxService) private readonly inboxService: InboxService,
    @Inject(InboxEventsService) private readonly eventsService: InboxEventsService,
  ) {}

  @Roles('CLIENT_OWNER', 'CLIENT_AGENT')
  @Get('conversations')
  listConversations(
    @CurrentUser() actor: AuthenticatedUser,
    @Query(new ZodValidationPipe(inboxQuerySchema)) query: InboxQueryInput,
  ) {
    return this.inboxService.listConversations(query, actor.id);
  }

  @Roles('CLIENT_OWNER', 'CLIENT_AGENT')
  @Get('counts')
  counts(@CurrentUser() actor: AuthenticatedUser) {
    return this.inboxService.counts(actor.id);
  }

  @Roles('CLIENT_OWNER', 'CLIENT_AGENT')
  @Get('agents')
  agents() {
    return this.inboxService.agents();
  }

  @Roles('CLIENT_OWNER', 'CLIENT_AGENT')
  @Patch('conversations/:id/assign')
  assign(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(assignConversationSchema)) body: AssignConversationInput,
  ) {
    return this.inboxService.assign(actor, id, body);
  }

  @Roles('CLIENT_OWNER', 'CLIENT_AGENT')
  @Patch('conversations/:id/closed')
  setClosed(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(closeConversationSchema)) body: CloseConversationInput,
  ) {
    return this.inboxService.setClosed(id, body.closed);
  }

  @Roles('CLIENT_OWNER', 'CLIENT_AGENT')
  @Get('conversations/:id')
  getConversation(@Param('id') id: string) {
    return this.inboxService.getConversation(id);
  }

  @Roles('CLIENT_OWNER', 'CLIENT_AGENT')
  @Post('conversations/:id/messages')
  sendReply(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(sendInboxReplySchema)) body: SendInboxReplyInput,
  ) {
    return this.inboxService.sendHumanReply(actor, id, body);
  }

  @Roles('CLIENT_OWNER', 'CLIENT_AGENT')
  @Post('conversations/:id/handoff')
  handoff(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(handoffToggleSchema)) body: HandoffToggleInput,
  ) {
    return this.inboxService.handoffToHuman(actor, id, body);
  }

  @Roles('CLIENT_OWNER', 'CLIENT_AGENT')
  @Post('conversations/:id/resume-ai')
  resumeAi(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.inboxService.resumeAi(actor, id);
  }

  @Roles('CLIENT_OWNER', 'CLIENT_AGENT')
  @Delete('conversations/:id')
  deleteConversation(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.inboxService.deleteConversation(actor, id);
  }

  @Roles('CLIENT_OWNER', 'CLIENT_AGENT')
  @Sse('events')
  streamEvents(): Observable<{ type?: string; data: unknown }> {
    const tenantId = requireTenantId();
    return this.eventsService.streamForTenant(tenantId);
  }
}
