import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { z } from 'zod';
import {
  createFlowSchema,
  flowFolderSchema,
  moveFlowSchema,
  saveFlowSchema,
  simulateFlowSchema,
  testWebhookSchema,
  toggleFlowSchema,
  type CreateFlowInput,
  type SaveFlowInput,
  type SimulateFlowInput,
  type TestWebhookInput,
} from '@replymate/shared';
import { Roles } from '../../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { FlowsService } from './flows.service';

@Controller('flows')
export class FlowsController {
  constructor(@Inject(FlowsService) private readonly flows: FlowsService) {}

  @Roles('CLIENT_OWNER', 'CLIENT_AGENT')
  @Get()
  list(
    @Query('search') search?: string,
    @Query('folderId') folderId?: string,
    @Query('trash') trash?: string,
    @Query('state') state?: string,
    @Query('trigger') trigger?: string,
  ) {
    return this.flows.list({
      search: search?.trim().slice(0, 100) || undefined,
      folderId: folderId || undefined,
      trash: trash === 'true',
      state: state === 'live' || state === 'off' ? state : undefined,
      trigger: trigger === 'NEW_CUSTOMER' || trigger === 'KEYWORD' || trigger === 'GENERAL' || trigger === 'NONE' ? trigger : undefined,
    });
  }

  @Roles('CLIENT_OWNER')
  @Post()
  create(@Body(new ZodValidationPipe(createFlowSchema)) body: CreateFlowInput) {
    return this.flows.create(body);
  }

  // Folders (before ':id' routes)
  @Roles('CLIENT_OWNER', 'CLIENT_AGENT')
  @Get('folders')
  listFolders() {
    return this.flows.listFolders();
  }

  @Roles('CLIENT_OWNER')
  @Post('folders')
  createFolder(@Body(new ZodValidationPipe(flowFolderSchema)) body: { name: string }) {
    return this.flows.createFolder(body.name);
  }

  @Roles('CLIENT_OWNER')
  @Patch('folders/:folderId')
  renameFolder(@Param('folderId') folderId: string, @Body(new ZodValidationPipe(flowFolderSchema)) body: { name: string }) {
    return this.flows.renameFolder(folderId, body.name);
  }

  @Roles('CLIENT_OWNER')
  @Delete('folders/:folderId')
  deleteFolder(@Param('folderId') folderId: string) {
    return this.flows.deleteFolder(folderId);
  }

  @Roles('CLIENT_OWNER')
  @Delete('trash')
  emptyTrash() {
    return this.flows.emptyTrash();
  }

  @Roles('CLIENT_OWNER', 'CLIENT_AGENT')
  @Post('simulate')
  simulate(@Body(new ZodValidationPipe(simulateFlowSchema)) body: SimulateFlowInput) {
    return this.flows.simulate(body);
  }

  @Roles('CLIENT_OWNER')
  @Post('media')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 16 * 1024 * 1024 } }))
  uploadMedia(@UploadedFile() file: Express.Multer.File | undefined) {
    return this.flows.uploadMedia(file);
  }

  @Roles('CLIENT_OWNER')
  @Post('webhook-test')
  testWebhook(@Body(new ZodValidationPipe(testWebhookSchema)) body: TestWebhookInput) {
    return this.flows.testWebhook(body);
  }

  @Roles('CLIENT_OWNER', 'CLIENT_AGENT')
  @Get('media')
  async getMedia(@Query('key') key: string, @Res() res: Response): Promise<void> {
    const file = await this.flows.getMedia(key);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.send(file.buffer);
  }

  @Roles('CLIENT_OWNER', 'CLIENT_AGENT')
  @Get(':id')
  get(@Param('id') id: string) {
    return this.flows.get(id);
  }

  @Roles('CLIENT_OWNER', 'CLIENT_AGENT')
  @Get(':id/metrics')
  metrics(@Param('id') id: string) {
    return this.flows.metrics(id);
  }

  /** Saves a draft; customers keep the published version until Publish. */
  @Roles('CLIENT_OWNER')
  @Put(':id')
  save(@Param('id') id: string, @Body(new ZodValidationPipe(saveFlowSchema)) body: SaveFlowInput) {
    return this.flows.saveDraft(id, body);
  }

  @Roles('CLIENT_OWNER')
  @Post(':id/publish')
  publish(@Param('id') id: string) {
    return this.flows.publish(id);
  }

  @Roles('CLIENT_OWNER')
  @Post(':id/discard')
  discard(@Param('id') id: string) {
    return this.flows.discardDraft(id);
  }

  @Roles('CLIENT_OWNER')
  @Patch(':id/enabled')
  setEnabled(@Param('id') id: string, @Body(new ZodValidationPipe(toggleFlowSchema)) body: { enabled: boolean }) {
    return this.flows.setEnabled(id, body.enabled);
  }

  @Roles('CLIENT_OWNER')
  @Patch(':id/name')
  rename(@Param('id') id: string, @Body(new ZodValidationPipe(z.object({ name: z.string().trim().min(1).max(120) }))) body: { name: string }) {
    return this.flows.rename(id, body.name);
  }

  @Roles('CLIENT_OWNER')
  @Patch(':id/folder')
  move(@Param('id') id: string, @Body(new ZodValidationPipe(moveFlowSchema)) body: { folderId: string | null }) {
    return this.flows.move(id, body.folderId);
  }

  @Roles('CLIENT_OWNER')
  @Post(':id/duplicate')
  duplicate(@Param('id') id: string) {
    return this.flows.duplicate(id);
  }

  @Roles('CLIENT_OWNER')
  @Post(':id/restore')
  restore(@Param('id') id: string) {
    return this.flows.restore(id);
  }

  /** Moves to Trash. */
  @Roles('CLIENT_OWNER')
  @Delete(':id')
  trash(@Param('id') id: string) {
    return this.flows.trash(id);
  }

  @Roles('CLIENT_OWNER')
  @Delete(':id/forever')
  purge(@Param('id') id: string) {
    return this.flows.purge(id);
  }
}
