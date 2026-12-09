import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import {
  inviteTeamMemberSchema,
  InviteTeamMemberInput,
  updateTeamMemberStatusSchema,
  UpdateTeamMemberStatusInput,
} from '@replymate/shared';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { TeamService } from './team.service';

@Controller('team')
export class TeamController {
  constructor(@Inject(TeamService) private readonly teamService: TeamService) {}

  @Roles('SUPER_ADMIN', 'CLIENT_OWNER')
  @Get('members')
  listMembers() {
    return this.teamService.listMembers();
  }

  @Roles('SUPER_ADMIN', 'CLIENT_OWNER')
  @Post('invite')
  inviteMember(
    @CurrentUser() actor: AuthenticatedUser,
    @Body(new ZodValidationPipe(inviteTeamMemberSchema)) body: InviteTeamMemberInput,
  ) {
    return this.teamService.inviteMember(actor, body);
  }

  @Roles('SUPER_ADMIN', 'CLIENT_OWNER')
  @Post('members/:id/resend-invite')
  resendInvite(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string) {
    return this.teamService.resendInvite(actor, id);
  }

  @Roles('SUPER_ADMIN', 'CLIENT_OWNER')
  @Patch('members/:id/status')
  updateStatus(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateTeamMemberStatusSchema)) body: UpdateTeamMemberStatusInput,
  ) {
    return this.teamService.updateMemberStatus(actor, id, body);
  }

  @Roles('SUPER_ADMIN', 'CLIENT_OWNER')
  @Delete('members/:id')
  removeMember(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string) {
    return this.teamService.removeMember(actor, id);
  }
}
