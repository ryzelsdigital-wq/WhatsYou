import { Controller, Get, Inject, Query } from '@nestjs/common';
import { listHandoffLogsQuerySchema, type ListHandoffLogsQuery } from '@replymate/shared';
import { Roles } from '../../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { AssistantDebugService } from './assistant-debug.service';

@Controller('assistant-debug')
export class AssistantDebugController {
  constructor(@Inject(AssistantDebugService) private readonly debug: AssistantDebugService) {}

  @Roles('CLIENT_OWNER', 'CLIENT_AGENT')
  @Get('handoffs')
  handoffs(@Query(new ZodValidationPipe(listHandoffLogsQuerySchema)) query: ListHandoffLogsQuery) {
    return this.debug.handoffs(query);
  }
}
