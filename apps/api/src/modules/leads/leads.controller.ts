import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  createExportJobSchema,
  CreateExportJobInput,
  listLeadsQuerySchema,
  ListLeadsQuery,
  updateLeadSchema,
  UpdateLeadInput,
} from '@replymate/shared';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { LeadsService } from './leads.service';

@Controller('leads')
export class LeadsController {
  constructor(@Inject(LeadsService) private readonly leadsService: LeadsService) {}

  @Roles('CLIENT_OWNER', 'CLIENT_AGENT')
  @Get()
  listLeads(@Query(new ZodValidationPipe(listLeadsQuerySchema)) query: ListLeadsQuery) {
    return this.leadsService.listLeads(query);
  }

  @Roles('CLIENT_OWNER', 'CLIENT_AGENT')
  @Get('exports')
  listExports() {
    return this.leadsService.listExports();
  }

  @Roles('CLIENT_OWNER', 'CLIENT_AGENT')
  @Post('exports')
  createExport(
    @CurrentUser() actor: AuthenticatedUser,
    @Body(new ZodValidationPipe(createExportJobSchema)) body: CreateExportJobInput,
  ) {
    return this.leadsService.createExport(actor, body);
  }

  @Roles('CLIENT_OWNER', 'CLIENT_AGENT')
  @Get('exports/:id/download')
  async downloadExport(@Param('id') id: string, @Res() res: Response): Promise<void> {
    const file = await this.leadsService.getExportFile(id);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.send(file.buffer);
  }

  @Roles('CLIENT_OWNER', 'CLIENT_AGENT')
  @Get(':id')
  getLead(@Param('id') id: string) {
    return this.leadsService.getLead(id);
  }

  @Roles('CLIENT_OWNER', 'CLIENT_AGENT')
  @Patch(':id')
  updateLead(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateLeadSchema)) body: UpdateLeadInput,
  ) {
    return this.leadsService.updateLead(actor, id, body);
  }
}
