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
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  bulkContactsSchema,
  createContactSchema,
  listContactsQuerySchema,
  renameTagSchema,
  updateContactSchema,
  type BulkContactsInput,
  type CreateContactInput,
  type ListContactsQuery,
  type UpdateContactInput,
} from '@replymate/shared';
import { z } from 'zod';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { ContactsService } from './contacts.service';

@Controller('contacts')
export class ContactsController {
  constructor(@Inject(ContactsService) private readonly contacts: ContactsService) {}

  @Roles('CLIENT_OWNER', 'CLIENT_AGENT')
  @Get()
  list(@Query(new ZodValidationPipe(listContactsQuerySchema)) query: ListContactsQuery) {
    return this.contacts.list(query);
  }

  @Roles('CLIENT_OWNER', 'CLIENT_AGENT')
  @Get('tags')
  tags() {
    return this.contacts.tags();
  }

  @Roles('CLIENT_OWNER', 'CLIENT_AGENT')
  @Post()
  create(@Body(new ZodValidationPipe(createContactSchema)) body: CreateContactInput) {
    return this.contacts.create(body);
  }

  @Roles('CLIENT_OWNER')
  @Post('import')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 * 1024 * 1024 } }))
  importCsv(@UploadedFile() file: Express.Multer.File | undefined, @Body('tag') tag?: string) {
    return this.contacts.importCsv(file, tag);
  }

  @Roles('CLIENT_OWNER', 'CLIENT_AGENT')
  @Post('bulk')
  bulk(@Body(new ZodValidationPipe(bulkContactsSchema)) body: BulkContactsInput, @CurrentUser() actor: AuthenticatedUser) {
    if (body.action === 'delete' && actor.role !== 'CLIENT_OWNER') {
      return { affected: 0 };
    }
    return this.contacts.bulk(actor, body);
  }

  @Roles('CLIENT_OWNER')
  @Patch('tags/rename')
  renameTag(@Body(new ZodValidationPipe(renameTagSchema)) body: { from: string; to: string }) {
    return this.contacts.renameTag(body.from, body.to);
  }

  @Roles('CLIENT_OWNER')
  @Post('tags/delete')
  deleteTag(@Body(new ZodValidationPipe(z.object({ tag: z.string().trim().min(1).max(40) }))) body: { tag: string }) {
    return this.contacts.renameTag(body.tag, null);
  }

  @Roles('CLIENT_OWNER', 'CLIENT_AGENT')
  @Get(':id')
  get(@Param('id') id: string) {
    return this.contacts.get(id);
  }

  @Roles('CLIENT_OWNER', 'CLIENT_AGENT')
  @Patch(':id')
  update(@Param('id') id: string, @Body(new ZodValidationPipe(updateContactSchema)) body: UpdateContactInput) {
    return this.contacts.update(id, body);
  }

  @Roles('CLIENT_OWNER')
  @Delete(':id')
  remove(@Param('id') id: string, @CurrentUser() actor: AuthenticatedUser) {
    return this.contacts.remove(actor, id);
  }
}
