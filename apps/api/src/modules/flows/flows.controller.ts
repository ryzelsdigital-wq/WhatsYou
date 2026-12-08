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
import {
  saveFlowSchema,
  testWebhookSchema,
  toggleFlowSchema,
  type SaveFlowInput,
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
  list() {
    return this.flows.list();
  }

  @Roles('CLIENT_OWNER')
  @Post()
  create(@Body(new ZodValidationPipe(saveFlowSchema)) body: SaveFlowInput) {
    return this.flows.create(body);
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

  @Roles('CLIENT_OWNER')
  @Put(':id')
  update(@Param('id') id: string, @Body(new ZodValidationPipe(saveFlowSchema)) body: SaveFlowInput) {
    return this.flows.update(id, body);
  }

  @Roles('CLIENT_OWNER')
  @Patch(':id/enabled')
  setEnabled(@Param('id') id: string, @Body(new ZodValidationPipe(toggleFlowSchema)) body: { enabled: boolean }) {
    return this.flows.setEnabled(id, body.enabled);
  }

  @Roles('CLIENT_OWNER')
  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.flows.remove(id);
  }
}
