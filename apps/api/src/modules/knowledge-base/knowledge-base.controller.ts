import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import {
  type AiSettingsDto,
  ingestUrlSchema,
  type IngestUrlInput,
  testAiKeySchema,
  type TestAiKeyInput,
  type TestAiKeyResultDto,
  testBotInputSchema,
  TestBotInput,
  testGuardSchema,
  type TestGuardInput,
  type TestGuardResultDto,
  type GuardSuggestionDto,
  updateAiSettingsSchema,
  UpdateAiSettingsInput,
  updateUnansweredStatusSchema,
  UpdateUnansweredStatusInput,
} from '@replymate/shared';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { KnowledgeBaseService } from './knowledge-base.service';

@Controller('knowledge-base')
export class KnowledgeBaseController {
  constructor(
    @Inject(KnowledgeBaseService) private readonly kbService: KnowledgeBaseService,
  ) {}

  @Roles('CLIENT_OWNER', 'CLIENT_AGENT')
  @Get('documents')
  listDocuments() {
    return this.kbService.listDocuments();
  }

  @Roles('CLIENT_OWNER')
  @Post('documents/upload')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 50 * 1024 * 1024 },
    }),
  )
  uploadDocument(
    @CurrentUser() actor: AuthenticatedUser,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body('title') title?: string,
  ) {
    return this.kbService.uploadDocument(actor, file, title);
  }

  @Roles('CLIENT_OWNER')
  @Post('documents/url')
  ingestUrl(
    @CurrentUser() actor: AuthenticatedUser,
    @Body(new ZodValidationPipe(ingestUrlSchema)) body: IngestUrlInput,
  ) {
    return this.kbService.ingestUrl(actor, body);
  }

  @Roles('CLIENT_OWNER', 'CLIENT_AGENT')
  @Get('documents/:id/download')
  async downloadDocument(@Param('id') id: string, @Res() res: Response): Promise<void> {
    const file = await this.kbService.downloadDocument(id);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName.replace(/["\\\r\n]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(file.fileName)}`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(file.buffer);
  }

  @Roles('CLIENT_OWNER')
  @Post('documents/:id/reindex')
  reindex(@Param('id') id: string) {
    return this.kbService.reindexDocument(id);
  }

  @Roles('CLIENT_OWNER')
  @Delete('documents/:id')
  deleteDocument(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string) {
    return this.kbService.deleteDocument(actor, id);
  }

  @Roles('CLIENT_OWNER', 'CLIENT_AGENT')
  @Post('test-bot')
  testBot(@Body(new ZodValidationPipe(testBotInputSchema)) body: TestBotInput) {
    return this.kbService.testBot(body);
  }

  @Roles('CLIENT_OWNER', 'CLIENT_AGENT')
  @Get('unanswered')
  listUnanswered() {
    return this.kbService.listUnansweredQuestions();
  }

  @Roles('CLIENT_OWNER', 'CLIENT_AGENT')
  @Patch('unanswered/:id')
  updateUnanswered(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateUnansweredStatusSchema)) body: UpdateUnansweredStatusInput,
  ) {
    return this.kbService.updateUnansweredStatus(id, body);
  }

  @Roles('CLIENT_OWNER', 'CLIENT_AGENT')
  @Get('ai-settings')
  getAiSettings(): Promise<AiSettingsDto> {
    return this.kbService.getAiSettings();
  }

  @Roles('CLIENT_OWNER')
  @Patch('ai-settings')
  updateAiSettings(
    @CurrentUser() actor: AuthenticatedUser,
    @Body(new ZodValidationPipe(updateAiSettingsSchema)) body: UpdateAiSettingsInput,
  ): Promise<AiSettingsDto> {
    return this.kbService.updateAiSettings(actor, body);
  }

  @Roles('CLIENT_OWNER')
  @Post('ai-settings/test-key')
  testAiKey(
    @Body(new ZodValidationPipe(testAiKeySchema)) body: TestAiKeyInput,
  ): Promise<TestAiKeyResultDto> {
    return this.kbService.testAiKey(body);
  }

  @Roles('CLIENT_OWNER', 'CLIENT_AGENT')
  @Post('ai-settings/guard/test')
  testGuard(
    @Body(new ZodValidationPipe(testGuardSchema)) body: TestGuardInput,
  ): Promise<TestGuardResultDto> {
    return this.kbService.testGuard(body);
  }

  @Roles('CLIENT_OWNER')
  @Post('ai-settings/guard/suggest')
  suggestGuardTopics(): Promise<GuardSuggestionDto> {
    return this.kbService.suggestGuardTopics();
  }

  @Roles('CLIENT_OWNER', 'CLIENT_AGENT')
  @Get('answer-memory')
  answerMemoryStats() {
    return this.kbService.answerMemoryStats();
  }

  @Roles('CLIENT_OWNER')
  @Delete('answer-memory')
  clearAnswerMemory() {
    return this.kbService.clearAnswerMemory();
  }
}
