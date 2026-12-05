import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Inject,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { updateSheetsConfigSchema, UpdateSheetsConfigInput } from '@replymate/shared';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { SheetsService } from './sheets.service';

@Controller('sheets')
export class SheetsController {
  constructor(@Inject(SheetsService) private readonly sheetsService: SheetsService) {}

  @Roles('CLIENT_OWNER')
  @Get('config')
  getConfig() {
    return this.sheetsService.getConfig();
  }

  @Roles('CLIENT_OWNER')
  @Patch('config')
  updateConfig(
    @CurrentUser() actor: AuthenticatedUser,
    @Body(new ZodValidationPipe(updateSheetsConfigSchema)) body: UpdateSheetsConfigInput,
  ) {
    return this.sheetsService.updateConfig(actor, body);
  }

  @Roles('CLIENT_OWNER')
  @Get('oauth/url')
  getOAuthUrl(@CurrentUser() actor: AuthenticatedUser) {
    return this.sheetsService.getOAuthUrl(actor);
  }

  @Public()
  @Get('oauth/callback')
  async oauthCallback(
    @Query('code') code: string | undefined,
    @Query('state') state: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    if (!code || !state) {
      throw new BadRequestException('Missing Google OAuth code or state.');
    }
    const redirectUrl = await this.sheetsService.handleOAuthCallback(code, state);
    res.redirect(redirectUrl);
  }

  @Roles('CLIENT_OWNER')
  @Post('sync')
  syncNow() {
    return this.sheetsService.triggerSync();
  }

  @Roles('CLIENT_OWNER')
  @Post('disconnect')
  disconnect(@CurrentUser() actor: AuthenticatedUser) {
    return this.sheetsService.disconnect(actor);
  }
}
