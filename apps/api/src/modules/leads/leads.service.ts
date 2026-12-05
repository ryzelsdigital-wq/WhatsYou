import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { ObjectStorageService } from '@replymate/core';
import { requireTenantId } from '@replymate/database';
import type {
  CreateExportJobInput,
  ExportJobDto,
  LeadDetailDto,
  LeadItemDto,
  LeadListResponseDto,
  ListLeadsQuery,
  UpdateLeadInput,
} from '@replymate/shared';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { getApiEnv } from '../../config/env.schema';
import { PrismaService } from '../../prisma/prisma.module';
import { QueuesService } from '../../queues/queues.module';

@Injectable()
export class LeadsService {
  private readonly storage: ObjectStorageService;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(QueuesService) private readonly queues: QueuesService,
  ) {
    const env = getApiEnv();
    this.storage = new ObjectStorageService({
      accountId: env.R2_ACCOUNT_ID,
      endpoint: env.R2_ENDPOINT,
      accessKeyId: env.R2_ACCESS_KEY_ID,
      secretAccessKey: env.R2_SECRET_ACCESS_KEY,
      bucketName: env.R2_BUCKET_NAME,
      nodeEnv: env.NODE_ENV,
    });
  }

  async listLeads(query: ListLeadsQuery): Promise<LeadListResponseDto> {
    const where: Record<string, unknown> = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.score ? { score: query.score } : {}),
      ...(query.search
        ? {
            OR: [
              { name: { contains: query.search, mode: 'insensitive' } },
              { phoneNumber: { contains: query.search, mode: 'insensitive' } },
              { city: { contains: query.search, mode: 'insensitive' } },
              { interest: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const skip = (query.page - 1) * query.pageSize;
    const [total, rows] = await Promise.all([
      this.prisma.scoped.lead.count({ where }),
      this.prisma.scoped.lead.findMany({
        where,
        skip,
        take: query.pageSize,
        orderBy: [{ lastMessageAt: 'desc' }, { updatedAt: 'desc' }],
        include: {
          conversation: { select: { id: true } },
        },
      }),
    ]);

    return {
      total,
      page: query.page,
      pageSize: query.pageSize,
      items: rows.map((l) => this.mapLeadItem(l)),
    };
  }

  async getLead(leadId: string): Promise<LeadDetailDto> {
    const lead = await this.prisma.scoped.lead.findUnique({
      where: { id: leadId },
      include: {
        conversation: { select: { id: true } },
        activities: {
          orderBy: { createdAt: 'desc' },
          take: 40,
          include: { user: { select: { name: true } } },
        },
      },
    });

    if (!lead) {
      throw new NotFoundException('Lead not found.');
    }

    return {
      ...this.mapLeadItem(lead),
      activities: lead.activities.map((a) => ({
        id: a.id,
        type: a.type,
        userName: a.user?.name ?? null,
        metadata: (a.metadata as Record<string, unknown> | null) ?? null,
        createdAt: a.createdAt.toISOString(),
      })),
    };
  }

  async updateLead(
    actor: AuthenticatedUser,
    leadId: string,
    input: UpdateLeadInput,
  ): Promise<LeadItemDto> {
    const tenantId = requireTenantId();
    const existing = await this.prisma.scoped.lead.findUnique({
      where: { id: leadId },
    });
    if (!existing) {
      throw new NotFoundException('Lead not found.');
    }

    const { nextFollowUpAt, ...rest } = input;
    const updated = await this.prisma.raw.$transaction(async (tx) => {
      const saved = await tx.lead.update({
        where: { id: existing.id },
        data: {
          ...rest,
          ...(nextFollowUpAt !== undefined
            ? { nextFollowUpAt: nextFollowUpAt ? new Date(nextFollowUpAt) : null }
            : {}),
          sheetSyncPending: true,
        },
        include: {
          conversation: { select: { id: true } },
        },
      });

      await tx.leadActivity.create({
        data: {
          tenantId,
          leadId: existing.id,
          userId: actor.id,
          type: 'MANUAL_UPDATE',
          metadata: {
            fields: Object.keys(input),
          },
        },
      });

      return saved;
    });

    const sheetCfg = await this.prisma.scoped.googleSheetIntegration.findUnique({
      where: { tenantId },
      select: { isEnabled: true, encryptedRefreshToken: true, spreadsheetId: true },
    });
    if (sheetCfg?.isEnabled && sheetCfg.encryptedRefreshToken && sheetCfg.spreadsheetId) {
      await this.queues.enqueueSheetsSync({ tenantId, leadId: updated.id, fullSync: false });
    }

    return this.mapLeadItem(updated);
  }

  async listExports(): Promise<ExportJobDto[]> {
    const jobs = await this.prisma.scoped.exportJob.findMany({
      orderBy: { createdAt: 'desc' },
      take: 20,
    });
    return jobs.map((j) => ({
      id: j.id,
      format: j.format,
      status: j.status,
      rowCount: j.rowCount,
      errorMessage: j.errorMessage,
      createdAt: j.createdAt.toISOString(),
      completedAt: j.completedAt ? j.completedAt.toISOString() : null,
      expiresAt: j.expiresAt ? j.expiresAt.toISOString() : null,
    }));
  }

  async createExport(actor: AuthenticatedUser, input: CreateExportJobInput): Promise<ExportJobDto> {
    const tenantId = requireTenantId();
    const job = await this.prisma.scoped.exportJob.create({
      data: {
        tenantId,
        requestedByUserId: actor.id,
        format: input.format,
        status: 'PENDING',
        filters: {
          ...(input.status ? { status: input.status } : {}),
          ...(input.score ? { score: input.score } : {}),
          ...(input.search ? { search: input.search } : {}),
        },
      },
    });

    await this.queues.enqueueLeadExport({
      tenantId,
      exportJobId: job.id,
    });

    return {
      id: job.id,
      format: job.format,
      status: job.status,
      rowCount: job.rowCount,
      errorMessage: job.errorMessage,
      createdAt: job.createdAt.toISOString(),
      completedAt: null,
      expiresAt: null,
    };
  }

  async getExportFile(exportId: string): Promise<{
    buffer: Buffer;
    fileName: string;
    contentType: string;
  }> {
    const job = await this.prisma.scoped.exportJob.findUnique({
      where: { id: exportId },
    });
    if (!job || job.status !== 'COMPLETED' || !job.storageKey) {
      throw new NotFoundException('Completed export file not found.');
    }
    const buffer = await this.storage.downloadBuffer(job.storageKey);
    const ext = job.format === 'CSV' ? 'csv' : 'xlsx';
    return {
      buffer,
      fileName: `replymate-leads-${job.id.slice(-6)}.${ext}`,
      contentType:
        job.format === 'CSV'
          ? 'text/csv; charset=utf-8'
          : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    };
  }

  private mapLeadItem(l: {
    id: string;
    phoneNumber: string;
    name: string | null;
    city: string | null;
    interest: string | null;
    budget: string | null;
    quantity: string | null;
    preferredTime: string | null;
    notes: string | null;
    summary: string | null;
    status: LeadItemDto['status'];
    score: LeadItemDto['score'];
    source: string;
    lastMessageAt: Date | null;
    nextFollowUpAt: Date | null;
    sheetSyncPending: boolean;
    lastSheetSyncedAt: Date | null;
    conversation: { id: string } | null;
    createdAt: Date;
    updatedAt: Date;
  }): LeadItemDto {
    return {
      id: l.id,
      phoneNumber: l.phoneNumber,
      name: l.name,
      city: l.city,
      interest: l.interest,
      budget: l.budget,
      quantity: l.quantity,
      preferredTime: l.preferredTime,
      notes: l.notes,
      summary: l.summary,
      status: l.status,
      score: l.score,
      source: l.source,
      lastMessageAt: l.lastMessageAt ? l.lastMessageAt.toISOString() : null,
      nextFollowUpAt: l.nextFollowUpAt ? l.nextFollowUpAt.toISOString() : null,
      sheetSyncPending: l.sheetSyncPending,
      lastSheetSyncedAt: l.lastSheetSyncedAt ? l.lastSheetSyncedAt.toISOString() : null,
      conversationId: l.conversation?.id ?? null,
      createdAt: l.createdAt.toISOString(),
      updatedAt: l.updatedAt.toISOString(),
    };
  }
}
