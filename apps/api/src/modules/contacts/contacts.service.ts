import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, requireTenantId } from '@replymate/database';
import {
  normalizePhone,
  type BulkContactsInput,
  type ContactDetailDto,
  type ContactImportResultDto,
  type ContactItemDto,
  type ContactListDto,
  type ContactTagsDto,
  type CreateContactInput,
  type ListContactsQuery,
  type UpdateContactInput,
} from '@replymate/shared';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { PrismaService } from '../../prisma/prisma.module';
import { mapHeaders, parseCsv } from './csv';

const MAX_IMPORT_ROWS = 5000;
const MAX_TAG_SCAN = 50_000;

type LeadRow = {
  id: string;
  phoneNumber: string;
  name: string | null;
  contactName: string | null;
  tags: unknown;
  status: ContactItemDto['stage'];
  source: string;
  city: string | null;
  lastMessageAt: Date | null;
  createdAt: Date;
  conversation: { id: string } | null;
};

function asTags(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.filter((t): t is string => typeof t === 'string') : [];
}

function mergeTags(existing: string[], add: string[]): string[] {
  const out = [...existing];
  for (const t of add) {
    if (!out.some((x) => x.toLowerCase() === t.toLowerCase())) out.push(t);
  }
  return out.slice(0, 30);
}

function splitTags(raw: string | undefined): string[] {
  return (raw ?? '')
    .split(/[;|,]/)
    .map((t) => t.trim().slice(0, 40))
    .filter(Boolean);
}

@Injectable()
export class ContactsService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  private toItem(l: LeadRow): ContactItemDto {
    return {
      id: l.id,
      displayName: l.contactName || l.name || `+${l.phoneNumber}`,
      name: l.name,
      savedName: l.contactName,
      phoneNumber: l.phoneNumber,
      tags: asTags(l.tags),
      stage: l.status,
      source: l.source,
      city: l.city,
      conversationId: l.conversation?.id ?? null,
      lastMessageAt: l.lastMessageAt?.toISOString() ?? null,
      createdAt: l.createdAt.toISOString(),
    };
  }

  private where(query: Partial<ListContactsQuery>): Record<string, unknown> {
    const and: Record<string, unknown>[] = [];
    if (query.search) {
      const q = query.search;
      const digits = q.replace(/\D/g, '');
      and.push({
        OR: [
          { name: { contains: q } },
          { contactName: { contains: q } },
          { city: { contains: q } },
          ...(digits.length >= 3 ? [{ phoneNumber: { contains: digits.replace(/^0/, '') } }] : []),
        ],
      });
    }
    if (query.tag) and.push({ tags: { array_contains: [query.tag] } });
    if (query.untagged) {
      and.push({ OR: [{ tags: { equals: Prisma.DbNull } }, { tags: { equals: Prisma.JsonNull } }, { tags: { equals: [] } }] });
    }
    if (query.stage) and.push({ status: query.stage });
    if (query.source) and.push({ source: query.source });
    if (query.addedWithinDays) {
      and.push({ createdAt: { gte: new Date(Date.now() - query.addedWithinDays * 86_400_000) } });
    }
    return and.length ? { AND: and } : {};
  }

  private readonly listSelect = {
    id: true,
    phoneNumber: true,
    name: true,
    contactName: true,
    tags: true,
    status: true,
    source: true,
    city: true,
    lastMessageAt: true,
    createdAt: true,
    conversation: { select: { id: true } },
  } as const;

  async list(query: ListContactsQuery): Promise<ContactListDto> {
    const where = this.where(query);
    const [total, rows] = await Promise.all([
      this.prisma.scoped.lead.count({ where }),
      this.prisma.scoped.lead.findMany({
        where,
        select: this.listSelect,
        orderBy: [{ lastMessageAt: 'desc' }, { createdAt: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    return { total, page: query.page, pageSize: query.pageSize, items: rows.map((r) => this.toItem(r as LeadRow)) };
  }

  /** Every tag in use with how many contacts have it. */
  async tags(): Promise<ContactTagsDto> {
    const rows = await this.prisma.scoped.lead.findMany({ select: { tags: true }, take: MAX_TAG_SCAN });
    const counts = new Map<string, number>();
    let untagged = 0;
    for (const r of rows) {
      const tags = asTags(r.tags);
      if (tags.length === 0) untagged++;
      for (const t of tags) counts.set(t, (counts.get(t) ?? 0) + 1);
    }
    return {
      totalContacts: rows.length,
      untagged,
      tags: [...counts.entries()]
        .map(([tag, count]) => ({ tag, count }))
        .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag)),
    };
  }

  async get(id: string): Promise<ContactDetailDto> {
    const l = await this.prisma.scoped.lead.findUnique({
      where: { id },
      select: { ...this.listSelect, interest: true, budget: true, quantity: true, preferredTime: true, notes: true },
    });
    if (!l) throw new NotFoundException('Contact not found.');
    return {
      ...this.toItem(l as LeadRow),
      interest: l.interest,
      budget: l.budget,
      quantity: l.quantity,
      preferredTime: l.preferredTime,
      notes: l.notes,
    };
  }

  async create(input: CreateContactInput): Promise<ContactDetailDto> {
    const tenantId = requireTenantId();
    if (!input.phoneNumber) throw new BadRequestException('Enter a phone number with country code.');
    const existing = await this.prisma.scoped.lead.findFirst({ where: { phoneNumber: input.phoneNumber }, select: { id: true } });
    if (existing) throw new BadRequestException('A contact with this number already exists.');
    const lead = await this.prisma.scoped.lead.create({
      data: {
        tenantId,
        phoneNumber: input.phoneNumber,
        name: input.name,
        tags: mergeTags([], input.tags),
        city: input.city || null,
        notes: input.notes || null,
        source: 'MANUAL',
      },
      select: { id: true },
    });
    return this.get(lead.id);
  }

  async update(id: string, input: UpdateContactInput): Promise<ContactDetailDto> {
    const existing = await this.prisma.scoped.lead.findUnique({ where: { id }, select: { id: true } });
    if (!existing) throw new NotFoundException('Contact not found.');
    const data: Record<string, unknown> = { sheetSyncPending: true };
    for (const key of ['name', 'city', 'interest', 'budget', 'notes', 'status'] as const) {
      if (input[key] !== undefined) data[key] = input[key] === '' ? null : input[key];
    }
    if (input.tags) data.tags = mergeTags([], input.tags);
    await this.prisma.scoped.lead.update({ where: { id }, data });
    return this.get(id);
  }

  async remove(actor: AuthenticatedUser, id: string): Promise<{ deleted: number }> {
    return this.bulk(actor, { action: 'delete', ids: [id] }).then((r) => ({ deleted: r.affected }));
  }

  async bulk(actor: AuthenticatedUser, input: BulkContactsInput): Promise<{ affected: number }> {
    const tenantId = requireTenantId();
    if (input.action === 'delete') {
      // Deleting a contact also deletes its chat history
      const res = await this.prisma.scoped.lead.deleteMany({ where: { id: { in: input.ids } } });
      await this.prisma.scoped.auditLog.create({
        data: {
          tenantId,
          actorUserId: actor.id,
          actorRole: actor.role,
          action: 'CONTACTS_DELETED',
          resourceType: 'Lead',
          metadata: { count: res.count },
        },
      });
      return { affected: res.count };
    }
    if (input.action === 'setStage') {
      const res = await this.prisma.scoped.lead.updateMany({ where: { id: { in: input.ids } }, data: { status: input.stage, sheetSyncPending: true } });
      return { affected: res.count };
    }

    const rows = await this.prisma.scoped.lead.findMany({ where: { id: { in: input.ids } }, select: { id: true, tags: true } });
    let affected = 0;
    for (const r of rows) {
      const tags = asTags(r.tags);
      const next =
        input.action === 'addTag'
          ? mergeTags(tags, [input.tag])
          : tags.filter((t) => t.toLowerCase() !== input.tag.toLowerCase());
      if (next.length !== tags.length) {
        await this.prisma.scoped.lead.update({ where: { id: r.id }, data: { tags: next } });
        affected++;
      }
    }
    return { affected };
  }

  /** Renames a tag on every contact, or deletes it everywhere when `to` is null. */
  async renameTag(from: string, to: string | null): Promise<{ affected: number }> {
    const rows = await this.prisma.scoped.lead.findMany({
      where: { tags: { array_contains: [from] } },
      select: { id: true, tags: true },
      take: MAX_TAG_SCAN,
    });
    for (const r of rows) {
      const tags = asTags(r.tags).filter((t) => t !== from);
      await this.prisma.scoped.lead.update({ where: { id: r.id }, data: { tags: to ? mergeTags(tags, [to]) : tags } });
    }
    return { affected: rows.length };
  }

  async importCsv(file: { buffer: Buffer; originalname: string; size: number } | undefined, extraTag?: string): Promise<ContactImportResultDto> {
    const tenantId = requireTenantId();
    if (!file) throw new BadRequestException('Please choose a CSV file.');
    if (!/\.(csv|txt)$/i.test(file.originalname)) {
      throw new BadRequestException('Use a CSV file. In Excel or Google Sheets: File > Download > CSV.');
    }
    const rows = parseCsv(file.buffer.toString('utf8'));
    if (rows.length < 2) throw new BadRequestException('The file has no contacts. The first row should be column names.');
    const cols = mapHeaders(rows[0]!);
    if (cols.phone === undefined) {
      throw new BadRequestException('Add a column named "Phone" (or Mobile / WhatsApp) with the numbers.');
    }
    const body = rows.slice(1, MAX_IMPORT_ROWS + 1);
    const problems: string[] = [];
    let created = 0;
    let updated = 0;
    let skipped = 0;
    const seen = new Set<string>();
    const tagFromImport = extraTag?.trim().slice(0, 40);

    for (let i = 0; i < body.length; i++) {
      const r = body[i]!;
      const cell = (k: keyof typeof cols) => (cols[k] !== undefined ? r[cols[k]!] ?? '' : '');
      const phone = normalizePhone(cell('phone'));
      if (!phone) {
        skipped++;
        if (problems.length < 5) problems.push(`Row ${i + 2}: "${cell('phone') || 'empty'}" isn't a phone number.`);
        continue;
      }
      if (seen.has(phone)) {
        skipped++;
        continue;
      }
      seen.add(phone);

      const name = (cell('name') || [cell('firstName'), cell('lastName')].filter(Boolean).join(' ')).slice(0, 120) || null;
      const tags = mergeTags(splitTags(cell('tags')), tagFromImport ? [tagFromImport] : []);
      const city = cell('city').slice(0, 120) || null;
      const notes = cell('notes').slice(0, 2000) || null;

      const existing = await this.prisma.scoped.lead.findFirst({
        where: { phoneNumber: phone },
        select: { id: true, name: true, city: true, notes: true, tags: true },
      });
      if (existing) {
        // Keep what's already known; fill gaps and add tags
        await this.prisma.scoped.lead.update({
          where: { id: existing.id },
          data: {
            name: existing.name || name,
            city: existing.city || city,
            notes: existing.notes || notes,
            tags: mergeTags(asTags(existing.tags), tags),
          },
        });
        updated++;
      } else {
        await this.prisma.scoped.lead.create({
          data: { tenantId, phoneNumber: phone, name, city, notes, tags, source: 'IMPORT' },
        });
        created++;
      }
    }
    if (rows.length - 1 > MAX_IMPORT_ROWS) {
      problems.push(`Only the first ${MAX_IMPORT_ROWS} rows were imported.`);
    }
    return { created, updated, skipped, problems };
  }
}
