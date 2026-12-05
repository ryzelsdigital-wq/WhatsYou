import { createHash, randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  assertSafePublicUrl,
  createChatProvider,
  createEmbeddingProvider,
  createProviderClientForRawKey,
  encryptAes256Gcm,
  ObjectStorageService,
  type PlatformLlmKeys,
  SsrfBlockedError,
} from '@replymate/core';
import { requireTenantId } from '@replymate/database';
import {
  type AiSettingsDto,
  ALLOWED_DOCUMENT_EXTENSIONS,
  ALLOWED_DOCUMENT_MIME_TYPES,
  type BusinessHoursMap,
  type DocumentDto,
  type IngestUrlInput,
  type TestAiKeyInput,
  type TestAiKeyResultDto,
  type TestBotInput,
  type TestBotResponseDto,
  type UnansweredQuestionDto,
  type UpdateAiSettingsInput,
  type UpdateUnansweredStatusInput,
} from '@replymate/shared';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { getApiEnv } from '../../config/env.schema';
import { PrismaService } from '../../prisma/prisma.module';
import { QueuesService } from '../../queues/queues.module';
import { UsageService } from '../usage/usage.service';

@Injectable()
export class KnowledgeBaseService {
  private readonly storage: ObjectStorageService;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(QueuesService) private readonly queues: QueuesService,
    @Inject(UsageService) private readonly usageService: UsageService,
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

  async listDocuments(): Promise<DocumentDto[]> {
    const docs = await this.prisma.scoped.document.findMany({
      orderBy: { createdAt: 'desc' },
      include: {
        faqs: {
          orderBy: { createdAt: 'asc' },
          select: { id: true, question: true, answer: true },
        },
      },
    });

    return docs.map((d) => ({
      id: d.id,
      title: d.title,
      sourceType: d.sourceType,
      fileName: d.fileName,
      mimeType: d.mimeType,
      fileSizeBytes: d.fileSizeBytes,
      sourceUrl: d.sourceUrl,
      crawlMaxPages: d.crawlMaxPages,
      pagesCrawled: d.pagesCrawled,
      status: d.status,
      chunkCount: d.chunkCount,
      errorMessage: d.errorMessage,
      processedAt: d.processedAt ? d.processedAt.toISOString() : null,
      createdAt: d.createdAt.toISOString(),
      faqs: d.faqs,
    }));
  }

  async uploadDocument(
    actor: AuthenticatedUser,
    file: { originalname: string; mimetype: string; size: number; buffer: Buffer } | undefined,
    customTitle?: string,
  ): Promise<{ id: string; status: 'PENDING' }> {
    const tenantId = requireTenantId();
    if (!file) {
      throw new BadRequestException('Please attach a document file.');
    }

    const ext = file.originalname.split('.').pop()?.toLowerCase() ?? '';
    const extAllowed = (ALLOWED_DOCUMENT_EXTENSIONS as readonly string[]).includes(ext);
    const mimeAllowed = (ALLOWED_DOCUMENT_MIME_TYPES as readonly string[]).includes(file.mimetype);
    if (!extAllowed && !mimeAllowed) {
      throw new BadRequestException(
        'Unsupported file type. Allowed: PDF, DOCX, TXT, MD, CSV, XLSX.',
      );
    }

    const tenant = await this.prisma.raw.tenant.findUniqueOrThrow({
      where: { id: tenantId },
      include: { plan: true },
    });
    const limits = this.usageService.resolveEffectiveLimits(tenant);
    const maxBytes = tenant.plan.maxDocumentSizeMb * 1024 * 1024;
    if (file.size > maxBytes) {
      throw new BadRequestException(
        `File exceeds plan maximum size of ${tenant.plan.maxDocumentSizeMb} MB.`,
      );
    }

    const existingDocs = await this.prisma.scoped.document.count({});
    if (existingDocs >= limits.maxDocuments) {
      throw new ForbiddenException(
        `Document limit reached (${existingDocs}/${limits.maxDocuments}). Delete a document or upgrade your plan.`,
      );
    }

    const safeFileName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
    const storageKey = `tenants/${tenantId}/docs/${randomUUID()}-${safeFileName}`;
    const checksum = createHash('sha256').update(file.buffer).digest('hex');

    await this.storage.uploadBuffer({
      key: storageKey,
      body: file.buffer,
      contentType: file.mimetype || 'application/octet-stream',
    });

    const periodKey = this.usageService.getPeriodKey();
    const doc = await this.prisma.raw.$transaction(async (tx) => {
      const created = await tx.document.create({
        data: {
          tenantId,
          uploadedByUserId: actor.id,
          title: customTitle?.trim() || file.originalname,
          sourceType: 'FILE',
          fileName: file.originalname,
          mimeType: file.mimetype,
          fileSizeBytes: file.size,
          storageKey,
          checksumSha256: checksum,
          status: 'PENDING',
        },
      });

      const docCount = await tx.document.count({ where: { tenantId } });
      await tx.tenantUsage.upsert({
        where: { tenantId_periodKey: { tenantId, periodKey } },
        create: { tenantId, periodKey, documentsCount: docCount },
        update: { documentsCount: docCount },
      });

      await tx.auditLog.create({
        data: {
          tenantId,
          actorUserId: actor.id,
          actorRole: actor.role,
          action: 'DOCUMENT_UPLOADED',
          resourceType: 'Document',
          resourceId: created.id,
        },
      });

      return created;
    });

    await this.queues.enqueueKnowledgeIngestion({
      tenantId,
      documentId: doc.id,
    });

    return { id: doc.id, status: 'PENDING' };
  }

  async ingestUrl(
    actor: AuthenticatedUser,
    input: IngestUrlInput,
  ): Promise<{ id: string; status: 'PENDING' }> {
    const tenantId = requireTenantId();

    try {
      await assertSafePublicUrl(input.url);
    } catch (err) {
      if (err instanceof SsrfBlockedError) {
        throw new BadRequestException(err.message);
      }
      throw err;
    }

    const summary = await this.usageService.getTenantUsageSummary(tenantId);
    const existingDocs = await this.prisma.scoped.document.count({});
    if (existingDocs >= summary.limits.maxDocuments) {
      throw new ForbiddenException(
        `Document limit reached (${existingDocs}/${summary.limits.maxDocuments}).`,
      );
    }

    const parsedUrl = new URL(input.url);
    const title = input.title?.trim() || parsedUrl.hostname + parsedUrl.pathname;
    const periodKey = this.usageService.getPeriodKey();

    const doc = await this.prisma.raw.$transaction(async (tx) => {
      const created = await tx.document.create({
        data: {
          tenantId,
          uploadedByUserId: actor.id,
          title: title.slice(0, 160),
          sourceType: input.crawlSitemap ? 'SITEMAP' : 'URL',
          sourceUrl: input.url,
          crawlMaxPages: input.crawlSitemap ? Math.min(input.maxPages, 50) : 1,
          status: 'PENDING',
        },
      });

      const docCount = await tx.document.count({ where: { tenantId } });
      await tx.tenantUsage.upsert({
        where: { tenantId_periodKey: { tenantId, periodKey } },
        create: { tenantId, periodKey, documentsCount: docCount },
        update: { documentsCount: docCount },
      });

      return created;
    });

    await this.queues.enqueueKnowledgeIngestion({
      tenantId,
      documentId: doc.id,
    });

    return { id: doc.id, status: 'PENDING' };
  }

  async reindexDocument(documentId: string): Promise<{ id: string; status: 'PENDING' }> {
    const tenantId = requireTenantId();
    const doc = await this.prisma.scoped.document.findUnique({ where: { id: documentId } });
    if (!doc) {
      throw new NotFoundException('Document not found.');
    }

    await this.prisma.scoped.document.update({
      where: { id: documentId },
      data: { status: 'PENDING', errorMessage: null },
    });

    await this.queues.enqueueKnowledgeIngestion({
      tenantId,
      documentId,
    });

    return { id: documentId, status: 'PENDING' };
  }

  async deleteDocument(actor: AuthenticatedUser, documentId: string): Promise<{ deleted: true }> {
    const tenantId = requireTenantId();
    const doc = await this.prisma.scoped.document.findUnique({ where: { id: documentId } });
    if (!doc) {
      throw new NotFoundException('Document not found.');
    }

    if (doc.storageKey) {
      await this.storage.deleteObject(doc.storageKey).catch(() => {});
    }

    const periodKey = this.usageService.getPeriodKey();
    await this.prisma.raw.$transaction(async (tx) => {
      await tx.document.deleteMany({ where: { id: documentId, tenantId } });

      const [docCount, chunkCount] = await Promise.all([
        tx.document.count({ where: { tenantId } }),
        tx.documentChunk.count({ where: { tenantId } }),
      ]);

      await tx.tenantUsage.upsert({
        where: { tenantId_periodKey: { tenantId, periodKey } },
        create: { tenantId, periodKey, documentsCount: docCount, chunksCount: chunkCount },
        update: { documentsCount: docCount, chunksCount: chunkCount },
      });

      await tx.auditLog.create({
        data: {
          tenantId,
          actorUserId: actor.id,
          actorRole: actor.role,
          action: 'DOCUMENT_DELETED',
          resourceType: 'Document',
          resourceId: documentId,
        },
      });
    });

    return { deleted: true };
  }

  async testBot(input: TestBotInput): Promise<TestBotResponseDto> {
    const tenantId = requireTenantId();
    try {
      return await this.queues.runRagReplyAndWait({
        tenantId,
        query: input.question,
        source: 'TEST_BOT',
        history: [],
      });
    } catch (err) {
      throw new BadRequestException(
        err instanceof Error ? err.message : 'Test bot pipeline failed.',
      );
    }
  }

  async listUnansweredQuestions(): Promise<UnansweredQuestionDto[]> {
    const rows = await this.prisma.scoped.unansweredQuestion.findMany({
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return rows.map((r) => ({
      id: r.id,
      source: r.source,
      questionText: r.questionText,
      reason: r.reason,
      topSimilarityScore: r.topSimilarityScore,
      status: r.status,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  async updateUnansweredStatus(
    id: string,
    input: UpdateUnansweredStatusInput,
  ): Promise<UnansweredQuestionDto> {
    const existing = await this.prisma.scoped.unansweredQuestion.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('Unanswered question not found.');
    }

    const updated = await this.prisma.scoped.unansweredQuestion.update({
      where: { id },
      data: { status: input.status },
    });

    return {
      id: updated.id,
      source: updated.source,
      questionText: updated.questionText,
      reason: updated.reason,
      topSimilarityScore: updated.topSimilarityScore,
      status: updated.status,
      createdAt: updated.createdAt.toISOString(),
    };
  }

  async getAiSettings(): Promise<AiSettingsDto> {
    const tenantId = requireTenantId();
    const row = await this.prisma.scoped.tenantAiSettings.upsert({
      where: { tenantId },
      create: { tenantId },
      update: {},
    });

    return {
      provider: row.provider,
      chatModel: row.chatModel,
      embeddingModel: row.embeddingModel,
      useOwnApiKey: row.useOwnApiKey,
      hasApiKey: Boolean(row.encryptedApiKey),
      apiKeyLast4: row.apiKeyLast4,
      agentName: row.agentName,
      primaryGoal: row.primaryGoal,
      botDisclosureLine: row.botDisclosureLine,
      tone: row.tone,
      emojiPolicy: row.emojiPolicy,
      closingInstructions: row.closingInstructions,
      discountRules: row.discountRules,
      contactInfo: row.contactInfo,
      customInstructions: row.customInstructions,
      fallbackMessage: row.fallbackMessage,
      similarityThreshold: row.similarityThreshold,
      minConfidenceThreshold: row.minConfidenceThreshold,
      temperature: row.temperature,
      autoReplyEnabled: row.autoReplyEnabled,
      businessHoursEnabled: row.businessHoursEnabled,
      timezone: row.timezone,
      businessHoursJson: (row.businessHoursJson as BusinessHoursMap | null) ?? null,
      awayMessage: row.awayMessage,
      ownerAlertPhone: row.ownerAlertPhone,
      dailySummaryEnabled: row.dailySummaryEnabled,
      dailySummaryTime: row.dailySummaryTime,
    };
  }

  async testAiKey(input: TestAiKeyInput): Promise<TestAiKeyResultDto> {
    const tenantId = requireTenantId();
    const env = getApiEnv();
    const platformKeys: PlatformLlmKeys = {
      openaiApiKey: env.OPENAI_API_KEY || undefined,
      geminiApiKey: env.GEMINI_API_KEY || undefined,
      anthropicApiKey: env.ANTHROPIC_API_KEY || undefined,
      masterKeyHex: env.ENCRYPTION_MASTER_KEY,
    };

    const existing = await this.prisma.scoped.tenantAiSettings.findUnique({
      where: { tenantId },
    });

    const rawKey = input.apiKey?.trim();
    const chatClient = rawKey
      ? createProviderClientForRawKey(input.provider, rawKey)
      : createChatProvider(
          {
            provider: input.provider,
            useOwnApiKey: existing?.useOwnApiKey ?? true,
            encryptedApiKey: existing?.encryptedApiKey ?? null,
            apiKeyIv: existing?.apiKeyIv ?? null,
            apiKeyAuthTag: existing?.apiKeyAuthTag ?? null,
          },
          platformKeys,
        );

    try {
      await chatClient.chatComplete({
        model: input.chatModel,
        temperature: 0,
        maxTokens: 12,
        messages: [{ role: 'user', content: 'Reply with OK.' }],
      });
    } catch (err) {
      throw new BadRequestException(
        err instanceof Error ? err.message : 'API key verification failed.',
      );
    }

    let embeddingReady = false;
    try {
      const embedTarget =
        rawKey && (input.provider === 'OPENAI' || input.provider === 'GEMINI')
          ? {
              client: chatClient,
              model: input.provider === 'OPENAI' ? 'text-embedding-3-small' : 'gemini-embedding-001',
            }
          : createEmbeddingProvider(
              {
                provider: input.provider,
                useOwnApiKey: existing?.useOwnApiKey ?? true,
                encryptedApiKey: existing?.encryptedApiKey ?? null,
                apiKeyIv: existing?.apiKeyIv ?? null,
                apiKeyAuthTag: existing?.apiKeyAuthTag ?? null,
              },
              platformKeys,
            );
      if (embedTarget.client.embedTexts) {
        await embedTarget.client.embedTexts(['ReplyMate API key check'], embedTarget.model);
        embeddingReady = true;
      }
    } catch {
      embeddingReady = false;
    }

    return {
      ok: true,
      provider: input.provider,
      model: input.chatModel,
      embeddingReady,
      message: embeddingReady
        ? `${input.provider} API key verified for chat replies and Knowledge Base embeddings.`
        : `${input.provider} chat key verified (Knowledge Base embeddings require OpenAI or Gemini).`,
    };
  }

  async updateAiSettings(
    actor: AuthenticatedUser,
    input: UpdateAiSettingsInput,
  ): Promise<AiSettingsDto> {
    const tenantId = requireTenantId();
    const env = getApiEnv();
    const cleanedKey = input.apiKey?.trim();

    if (input.useOwnApiKey || cleanedKey) {
      const tenant = await this.prisma.raw.tenant.findUniqueOrThrow({
        where: { id: tenantId },
        include: { plan: { select: { allowByok: true } } },
      });
      if (!tenant.plan.allowByok) {
        throw new ForbiddenException('Your current plan does not include Bring Your Own API Key (BYOK).');
      }
    }

    const { apiKey: _rawKey, clearApiKey, ...rest } = input;
    const updateData: Record<string, unknown> = { ...rest };

    if (clearApiKey) {
      updateData.encryptedApiKey = null;
      updateData.apiKeyIv = null;
      updateData.apiKeyAuthTag = null;
      updateData.apiKeyLast4 = null;
      updateData.useOwnApiKey = false;
    } else if (cleanedKey) {
      const encrypted = encryptAes256Gcm(cleanedKey, env.ENCRYPTION_MASTER_KEY);
      updateData.encryptedApiKey = encrypted.ciphertext;
      updateData.apiKeyIv = encrypted.iv;
      updateData.apiKeyAuthTag = encrypted.authTag;
      updateData.apiKeyLast4 = cleanedKey.slice(-4);
      updateData.useOwnApiKey = input.useOwnApiKey ?? true;
    }

    await this.prisma.scoped.tenantAiSettings.upsert({
      where: { tenantId },
      create: { tenantId, ...updateData },
      update: updateData,
    });

    // If the user just saved an OpenAI/Gemini key, auto-retry docs that failed before a key was added
    if (cleanedKey) {
      const retryDocs = await this.prisma.scoped.document.findMany({
        where: {
          status: 'FAILED',
          errorMessage: { contains: 'API key' },
        },
        select: { id: true },
      });
      for (const doc of retryDocs) {
        await this.prisma.scoped.document.update({
          where: { id: doc.id },
          data: { status: 'PENDING', errorMessage: null },
        });
        await this.queues.enqueueKnowledgeIngestion({ tenantId, documentId: doc.id });
      }
    }

    await this.prisma.scoped.auditLog.create({
      data: {
        tenantId,
        actorUserId: actor.id,
        actorRole: actor.role,
        action: 'AI_SETTINGS_UPDATED',
        resourceType: 'TenantAiSettings',
        metadata: {
          updatedFields: Object.keys(rest),
          keyChanged: Boolean(cleanedKey || clearApiKey),
        },
      },
    });

    return this.getAiSettings();
  }
}
