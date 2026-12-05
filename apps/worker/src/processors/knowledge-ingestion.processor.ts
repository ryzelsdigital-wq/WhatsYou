import { randomUUID } from 'node:crypto';
import { Job, Worker } from 'bullmq';
import type { ConnectionOptions } from 'bullmq';
import { z } from 'zod';
import {
  createChatProvider,
  createEmbeddingProvider,
  createRedactedLogger,
  extractJsonFromText,
  ObjectStorageService,
  PlatformLlmKeys,
  renderPromptTemplate,
} from '@replymate/core';
import { getRawPrismaClient, runWithTenantContext } from '@replymate/database';
import { knowledgeIngestionJobSchema, QUEUE_NAMES } from '@replymate/shared';
import type { WorkerEnv } from '../config/env.schema';
import { crawlWebSource, extractDocumentSections } from '../parsers/document-extractor';
import { chunkExtractedSections } from '../parsers/heading-chunker';

const logger = createRedactedLogger('worker-kb-ingestion');
const EMBED_BATCH_SIZE = 32;

const faqArraySchema = z.array(
  z.object({
    question: z.string().trim().min(3),
    answer: z.string().trim().min(2),
  }),
);

function getPeriodKey(date = new Date()): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function createKnowledgeIngestionWorker(
  connection: ConnectionOptions,
  env: WorkerEnv,
  storage: ObjectStorageService,
): Worker {
  const rawPrisma = getRawPrismaClient();
  const platformKeys: PlatformLlmKeys = {
    openaiApiKey: env.OPENAI_API_KEY || undefined,
    geminiApiKey: env.GEMINI_API_KEY || undefined,
    anthropicApiKey: env.ANTHROPIC_API_KEY || undefined,
    masterKeyHex: env.ENCRYPTION_MASTER_KEY,
  };

  const worker = new Worker(
    QUEUE_NAMES.KNOWLEDGE_INGESTION,
    async (job: Job) => {
      const payload = knowledgeIngestionJobSchema.parse(job.data);

      return runWithTenantContext({ tenantId: payload.tenantId, role: 'SYSTEM_WORKER' }, async () => {
        const doc = await rawPrisma.document.findFirst({
          where: { id: payload.documentId, tenantId: payload.tenantId },
        });
        if (!doc) {
          logger.warn({ tenantId: payload.tenantId, documentId: payload.documentId }, 'Document missing; skipping');
          return { skipped: true };
        }

        await rawPrisma.document.update({
          where: { id: doc.id },
          data: { status: 'PROCESSING', errorMessage: null },
        });

        try {
          const [tenant, settings] = await Promise.all([
            rawPrisma.tenant.findUniqueOrThrow({
              where: { id: payload.tenantId },
              include: { plan: true },
            }),
            rawPrisma.tenantAiSettings.upsert({
              where: { tenantId: payload.tenantId },
              create: { tenantId: payload.tenantId },
              update: {},
            }),
          ]);

          const sections =
            doc.sourceType === 'FILE'
              ? await (async () => {
                  if (!doc.storageKey) {
                    throw new Error('Document storage key is missing.');
                  }
                  const buffer = await storage.downloadBuffer(doc.storageKey);
                  return extractDocumentSections({
                    buffer,
                    fileName: doc.fileName ?? doc.title,
                    mimeType: doc.mimeType ?? 'text/plain',
                    sourceName: doc.title,
                  });
                })()
              : await crawlWebSource({
                  sourceUrl: doc.sourceUrl ?? '',
                  crawlSitemap: doc.sourceType === 'SITEMAP',
                  maxPages: doc.crawlMaxPages ?? 50,
                  sourceName: doc.title,
                });

          const chunks = chunkExtractedSections(sections, {
            targetTokens: 350,
            overlapTokens: 60,
          });

          if (chunks.length === 0) {
            throw new Error('No extractable text content was found in this source.');
          }

          const existingOtherChunks = await rawPrisma.documentChunk.count({
            where: {
              tenantId: payload.tenantId,
              documentId: { not: doc.id },
            },
          });
          const maxChunksLimit =
            tenant.overrideMaxKnowledgeChunks ?? tenant.plan.maxKnowledgeChunks;
          if (existingOtherChunks + chunks.length > maxChunksLimit) {
            throw new Error(
              `Knowledge chunk limit exceeded (${existingOtherChunks + chunks.length} > ${maxChunksLimit}).`,
            );
          }

          const { client: embedClient, model: embedModel } = createEmbeddingProvider(
            settings,
            platformKeys,
          );

          const allVectors: number[][] = [];
          for (let i = 0; i < chunks.length; i += EMBED_BATCH_SIZE) {
            const batch = chunks.slice(i, i + EMBED_BATCH_SIZE);
            const result = await embedClient.embedTexts(
              batch.map((c) => c.content),
              embedModel,
            );
            allVectors.push(...result.vectors);
          }

          if (allVectors.length !== chunks.length) {
            throw new Error('Embedding count mismatch while indexing document.');
          }

          const periodKey = getPeriodKey();

          await rawPrisma.$transaction(async (tx) => {
            await tx.documentChunk.deleteMany({
              where: { documentId: doc.id, tenantId: payload.tenantId },
            });

            for (let idx = 0; idx < chunks.length; idx++) {
              const chunk = chunks[idx]!;
              const vector = allVectors[idx]!;
              const vectorLiteral = `[${vector.join(',')}]`;
              const chunkId = `chk_${randomUUID().replace(/-/g, '')}`;

              await tx.$executeRaw`
                INSERT INTO "DocumentChunk" (
                  "id", "tenantId", "documentId", "chunkIndex", "content",
                  "tokenCount", "metadata", "embedding", "embeddingModel", "createdAt"
                )
                VALUES (
                  ${chunkId},
                  ${payload.tenantId},
                  ${doc.id},
                  ${chunk.chunkIndex},
                  ${chunk.content},
                  ${chunk.tokenCount},
                  ${JSON.stringify(chunk.metadata)}::jsonb,
                  ${vectorLiteral}::vector,
                  ${embedModel},
                  NOW()
                )
              `;
            }

            const totalTenantChunks = await tx.documentChunk.count({
              where: { tenantId: payload.tenantId },
            });

            await tx.document.update({
              where: { id: doc.id },
              data: {
                status: 'READY',
                chunkCount: chunks.length,
                pagesCrawled: doc.sourceType === 'FILE' ? 1 : sections.length,
                errorMessage: null,
                processedAt: new Date(),
              },
            });

            await tx.tenantUsage.upsert({
              where: {
                tenantId_periodKey: { tenantId: payload.tenantId, periodKey },
              },
              create: {
                tenantId: payload.tenantId,
                periodKey,
                chunksCount: totalTenantChunks,
              },
              update: {
                chunksCount: totalTenantChunks,
              },
            });
          });

          // Best-effort auto-FAQ generation (English & Roman Urdu) for Test Bot quick prompts
          try {
            const chatClient = createChatProvider(settings, platformKeys);
            const combinedPreview = chunks
              .slice(0, 12)
              .map((c) => c.content)
              .join('\n\n')
              .slice(0, 16_000);
            const faqPrompt = renderPromptTemplate('document-faq', {
              document_text: combinedPreview,
            });
            const faqRes = await chatClient.chatComplete({
              model: settings.chatModel,
              temperature: 0.3,
              maxTokens: 1200,
              messages: [{ role: 'user', content: faqPrompt }],
            });
            const parsedFaqs = faqArraySchema
              .parse(JSON.parse(extractJsonFromText(faqRes.text)))
              .slice(0, 15);

            await rawPrisma.$transaction(async (tx) => {
              await tx.documentFaq.deleteMany({
                where: { documentId: doc.id, tenantId: payload.tenantId },
              });
              if (parsedFaqs.length > 0) {
                await tx.documentFaq.createMany({
                  data: parsedFaqs.map((f) => ({
                    tenantId: payload.tenantId,
                    documentId: doc.id,
                    question: f.question,
                    answer: f.answer,
                    isApproved: false,
                  })),
                });
              }
            });
          } catch {
            // FAQ preview generation is optional and never fails indexing
          }

          logger.info(
            { tenantId: payload.tenantId, documentId: doc.id, chunks: chunks.length },
            'Indexed knowledge document successfully',
          );

          return { ready: true, chunkCount: chunks.length };
        } catch (err) {
          const message =
            err instanceof Error ? err.message.slice(0, 400) : 'Document processing failed';
          await rawPrisma.document.update({
            where: { id: doc.id },
            data: {
              status: 'FAILED',
              errorMessage: message,
            },
          });
          logger.error(
            { tenantId: payload.tenantId, documentId: doc.id, errMessage: message },
            'Knowledge ingestion failed',
          );
          throw err;
        }
      });
    },
    {
      connection,
      concurrency: 3,
    },
  );

  return worker;
}

