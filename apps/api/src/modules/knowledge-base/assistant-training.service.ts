import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { ObjectStorageService } from '@replymate/core';
import { requireTenantId } from '@replymate/database';
import {
  ASSISTANT_FAQ_FILE_NAME,
  MAX_ASSISTANT_FAQS,
  MAX_ASSISTANT_IMPROVEMENTS,
  type AssistantFaqDto,
  type AssistantFaqInput,
  type AssistantFaqListDto,
  type AssistantImprovementDto,
  type AssistantImprovementInput,
  type ImprovementKind,
} from '@replymate/shared';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { getApiEnv } from '../../config/env.schema';
import { PrismaService } from '../../prisma/prisma.module';
import { QueuesService } from '../../queues/queues.module';

/** Owner-written FAQs (indexed into knowledge) and improvements (added to the assistant's instructions). */
@Injectable()
export class AssistantTrainingService {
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

  // ---------- FAQs ----------

  async listFaqs(): Promise<AssistantFaqListDto> {
    const [rows, doc] = await Promise.all([
      this.prisma.scoped.assistantFaq.findMany({ orderBy: { createdAt: 'desc' } }),
      this.prisma.scoped.document.findFirst({ where: { fileName: ASSISTANT_FAQ_FILE_NAME }, select: { status: true } }),
    ]);
    return { items: rows.map(toFaqDto), indexStatus: doc?.status ?? 'NONE' };
  }

  async createFaq(actor: AuthenticatedUser, input: AssistantFaqInput): Promise<AssistantFaqDto> {
    const tenantId = requireTenantId();
    const count = await this.prisma.scoped.assistantFaq.count({});
    if (count >= MAX_ASSISTANT_FAQS) throw new BadRequestException(`You can add up to ${MAX_ASSISTANT_FAQS} FAQs.`);
    const row = await this.prisma.scoped.assistantFaq.create({ data: { tenantId, question: input.question, answer: input.answer } });
    await this.syncFaqDocument(actor);
    return toFaqDto(row);
  }

  async updateFaq(actor: AuthenticatedUser, id: string, input: AssistantFaqInput): Promise<AssistantFaqDto> {
    await this.findFaq(id);
    const row = await this.prisma.scoped.assistantFaq.update({ where: { id }, data: { question: input.question, answer: input.answer } });
    await this.syncFaqDocument(actor);
    return toFaqDto(row);
  }

  async deleteFaq(actor: AuthenticatedUser, id: string): Promise<{ deleted: true }> {
    await this.findFaq(id);
    await this.prisma.scoped.assistantFaq.delete({ where: { id } });
    await this.syncFaqDocument(actor);
    return { deleted: true };
  }

  private async findFaq(id: string) {
    const row = await this.prisma.scoped.assistantFaq.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('FAQ not found.');
    return row;
  }

  /** Rebuilds the hidden "FAQs" knowledge document from all FAQs and re-indexes it. */
  private async syncFaqDocument(actor: AuthenticatedUser): Promise<void> {
    const tenantId = requireTenantId();
    const faqs = await this.prisma.scoped.assistantFaq.findMany({ orderBy: { createdAt: 'asc' } });
    const existing = await this.prisma.scoped.document.findFirst({ where: { fileName: ASSISTANT_FAQ_FILE_NAME } });
    const storageKey = `tenants/${tenantId}/docs/${ASSISTANT_FAQ_FILE_NAME}`;

    if (faqs.length === 0) {
      if (existing) {
        await this.prisma.raw.document.deleteMany({ where: { id: existing.id, tenantId } });
        await this.storage.deleteObject(storageKey).catch(() => {});
      }
      await this.prisma.raw.answerCache.deleteMany({ where: { tenantId } });
      return;
    }

    // One heading per FAQ, so each question becomes its own searchable piece
    const markdown = [
      '# Frequently asked questions (written by the business)',
      '',
      ...faqs.flatMap((f) => [`## ${f.question.replace(/\s+/g, ' ')}`, f.answer, '']),
    ].join('\n');
    const body = Buffer.from(markdown, 'utf8');
    await this.storage.uploadBuffer({ key: storageKey, body, contentType: 'text/markdown' });

    const data = {
      title: 'FAQs (from Assistant)',
      sourceType: 'FILE' as const,
      fileName: ASSISTANT_FAQ_FILE_NAME,
      mimeType: 'text/markdown',
      fileSizeBytes: body.length,
      storageKey,
      status: 'PENDING' as const,
      errorMessage: null,
    };
    const doc = existing
      ? await this.prisma.scoped.document.update({ where: { id: existing.id }, data })
      : await this.prisma.scoped.document.create({ data: { ...data, tenantId, uploadedByUserId: actor.id } });
    await this.queues.enqueueKnowledgeIngestion({ tenantId, documentId: doc.id });
  }

  // ---------- Improvements ----------

  async listImprovements(): Promise<AssistantImprovementDto[]> {
    const rows = await this.prisma.scoped.assistantImprovement.findMany({ orderBy: { createdAt: 'desc' } });
    return rows.map(toImprovementDto);
  }

  async createImprovement(input: AssistantImprovementInput): Promise<AssistantImprovementDto> {
    const tenantId = requireTenantId();
    const count = await this.prisma.scoped.assistantImprovement.count({});
    if (count >= MAX_ASSISTANT_IMPROVEMENTS) {
      throw new BadRequestException(`You can add up to ${MAX_ASSISTANT_IMPROVEMENTS} improvements.`);
    }
    const row = await this.prisma.scoped.assistantImprovement.create({
      data: {
        tenantId,
        kind: input.kind,
        phrase: input.kind === 'ALIAS' ? (input.phrase ?? '').trim() : null,
        text: input.text,
        enabled: input.enabled ?? true,
      },
    });
    await this.clearAnswerMemory();
    return toImprovementDto(row);
  }

  async updateImprovement(id: string, input: AssistantImprovementInput): Promise<AssistantImprovementDto> {
    await this.findImprovement(id);
    const row = await this.prisma.scoped.assistantImprovement.update({
      where: { id },
      data: {
        kind: input.kind,
        phrase: input.kind === 'ALIAS' ? (input.phrase ?? '').trim() : null,
        text: input.text,
        ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
      },
    });
    await this.clearAnswerMemory();
    return toImprovementDto(row);
  }

  async deleteImprovement(id: string): Promise<{ deleted: true }> {
    await this.findImprovement(id);
    await this.prisma.scoped.assistantImprovement.delete({ where: { id } });
    await this.clearAnswerMemory();
    return { deleted: true };
  }

  private async findImprovement(id: string) {
    const row = await this.prisma.scoped.assistantImprovement.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Improvement not found.');
    return row;
  }

  /** Saved answers may contradict a new correction, so start answer memory fresh. */
  private async clearAnswerMemory(): Promise<void> {
    const tenantId = requireTenantId();
    await this.prisma.raw.answerCache.deleteMany({ where: { tenantId } }).catch(() => {});
  }
}

function toFaqDto(r: { id: string; question: string; answer: string; updatedAt: Date }): AssistantFaqDto {
  return { id: r.id, question: r.question, answer: r.answer, updatedAt: r.updatedAt.toISOString() };
}

function toImprovementDto(r: {
  id: string;
  kind: string;
  phrase: string | null;
  text: string;
  enabled: boolean;
  updatedAt: Date;
}): AssistantImprovementDto {
  return {
    id: r.id,
    kind: (r.kind === 'ALIAS' ? 'ALIAS' : 'NOTE') as ImprovementKind,
    phrase: r.phrase,
    text: r.text,
    enabled: r.enabled,
    updatedAt: r.updatedAt.toISOString(),
  };
}
