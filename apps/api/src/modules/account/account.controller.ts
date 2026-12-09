import { Body, Controller, Delete, Get, Inject, Param, Patch, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import {
  AUTH_COOKIE_NAMES,
  changePasswordSchema,
  createApiTokenSchema,
  updateProfileSchema,
  updateWorkspaceSchema,
  type ChangePasswordInput,
  type CreateApiTokenInput,
  type UpdateProfileInput,
  type UpdateWorkspaceInput,
} from '@replymate/shared';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { AccountService } from './account.service';

function refreshCookie(req: Request): string | undefined {
  return (req.cookies as Record<string, string | undefined> | undefined)?.[AUTH_COOKIE_NAMES.REFRESH_TOKEN];
}

@Controller('account')
export class AccountController {
  constructor(@Inject(AccountService) private readonly account: AccountService) {}

  @Roles('CLIENT_OWNER', 'CLIENT_AGENT', 'SUPER_ADMIN')
  @Patch('profile')
  updateProfile(@CurrentUser() actor: AuthenticatedUser, @Body(new ZodValidationPipe(updateProfileSchema)) body: UpdateProfileInput) {
    return this.account.updateProfile(actor, body);
  }

  @Roles('CLIENT_OWNER', 'CLIENT_AGENT', 'SUPER_ADMIN')
  @Post('password')
  changePassword(
    @CurrentUser() actor: AuthenticatedUser,
    @Req() req: Request,
    @Body(new ZodValidationPipe(changePasswordSchema)) body: ChangePasswordInput,
  ) {
    return this.account.changePassword(actor, body, refreshCookie(req));
  }

  @Roles('CLIENT_OWNER', 'CLIENT_AGENT', 'SUPER_ADMIN')
  @Get('sessions')
  sessions(@CurrentUser() actor: AuthenticatedUser, @Req() req: Request) {
    return this.account.listSessions(actor, refreshCookie(req));
  }

  @Roles('CLIENT_OWNER', 'CLIENT_AGENT', 'SUPER_ADMIN')
  @Post('sessions/sign-out-others')
  signOutOthers(@CurrentUser() actor: AuthenticatedUser, @Req() req: Request) {
    return this.account.revokeOtherSessions(actor, refreshCookie(req));
  }

  @Roles('CLIENT_OWNER', 'CLIENT_AGENT', 'SUPER_ADMIN')
  @Delete('sessions/:id')
  revokeSession(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string) {
    return this.account.revokeSession(actor, id);
  }

  @Roles('CLIENT_OWNER', 'CLIENT_AGENT')
  @Get('workspace')
  workspace(@CurrentUser() actor: AuthenticatedUser) {
    return this.account.getWorkspace(actor);
  }

  @Roles('CLIENT_OWNER')
  @Patch('workspace')
  updateWorkspace(@CurrentUser() actor: AuthenticatedUser, @Body(new ZodValidationPipe(updateWorkspaceSchema)) body: UpdateWorkspaceInput) {
    return this.account.updateWorkspace(actor, body);
  }

  @Roles('CLIENT_OWNER')
  @Get('api-tokens')
  tokens() {
    return this.account.listTokens();
  }

  @Roles('CLIENT_OWNER')
  @Post('api-tokens')
  createToken(@CurrentUser() actor: AuthenticatedUser, @Body(new ZodValidationPipe(createApiTokenSchema)) body: CreateApiTokenInput) {
    return this.account.createToken(actor, body);
  }

  @Roles('CLIENT_OWNER')
  @Delete('api-tokens/:id')
  revokeToken(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string) {
    return this.account.revokeToken(actor, id);
  }
}
