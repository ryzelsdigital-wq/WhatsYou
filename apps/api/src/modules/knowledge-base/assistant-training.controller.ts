import { Body, Controller, Delete, Get, Inject, Param, Patch, Post } from '@nestjs/common';
import {
  assistantFaqInputSchema,
  assistantImprovementInputSchema,
  type AssistantFaqInput,
  type AssistantImprovementInput,
} from '@replymate/shared';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { AssistantTrainingService } from './assistant-training.service';

@Controller('assistant')
export class AssistantTrainingController {
  constructor(@Inject(AssistantTrainingService) private readonly training: AssistantTrainingService) {}

  @Roles('CLIENT_OWNER', 'CLIENT_AGENT')
  @Get('faqs')
  listFaqs() {
    return this.training.listFaqs();
  }

  @Roles('CLIENT_OWNER', 'CLIENT_AGENT')
  @Post('faqs')
  createFaq(@CurrentUser() actor: AuthenticatedUser, @Body(new ZodValidationPipe(assistantFaqInputSchema)) body: AssistantFaqInput) {
    return this.training.createFaq(actor, body);
  }

  @Roles('CLIENT_OWNER', 'CLIENT_AGENT')
  @Patch('faqs/:id')
  updateFaq(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(assistantFaqInputSchema)) body: AssistantFaqInput,
  ) {
    return this.training.updateFaq(actor, id, body);
  }

  @Roles('CLIENT_OWNER', 'CLIENT_AGENT')
  @Delete('faqs/:id')
  deleteFaq(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string) {
    return this.training.deleteFaq(actor, id);
  }

  @Roles('CLIENT_OWNER', 'CLIENT_AGENT')
  @Get('improvements')
  listImprovements() {
    return this.training.listImprovements();
  }

  @Roles('CLIENT_OWNER', 'CLIENT_AGENT')
  @Post('improvements')
  createImprovement(@Body(new ZodValidationPipe(assistantImprovementInputSchema)) body: AssistantImprovementInput) {
    return this.training.createImprovement(body);
  }

  @Roles('CLIENT_OWNER', 'CLIENT_AGENT')
  @Patch('improvements/:id')
  updateImprovement(@Param('id') id: string, @Body(new ZodValidationPipe(assistantImprovementInputSchema)) body: AssistantImprovementInput) {
    return this.training.updateImprovement(id, body);
  }

  @Roles('CLIENT_OWNER', 'CLIENT_AGENT')
  @Delete('improvements/:id')
  deleteImprovement(@Param('id') id: string) {
    return this.training.deleteImprovement(id);
  }
}
