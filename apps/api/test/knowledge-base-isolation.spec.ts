import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { createTenantScopedClient, runWithTenantContext } from '@replymate/database';
import { resetApiEnvCacheForTests } from '../src/config/env.schema';
import { KnowledgeBaseService } from '../src/modules/knowledge-base/knowledge-base.service';

describe('KnowledgeBaseService Tenant Isolation & Quotas', () => {
  const actor = {
    id: 'owner-A',
    email: 'owner@a.test',
    name: 'Owner A',
    role: 'CLIENT_OWNER' as const,
    tenantId: 'tenant-A',
  };

  function makeService(docsCount = 0) {
    resetApiEnvCacheForTests();
    process.env.DATABASE_URL = 'postgresql://u:p@localhost:5432/db';
    process.env.REDIS_URL = 'redis://localhost:6379';
    process.env.JWT_ACCESS_SECRET = 'test-access-secret-1234567890';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-1234567890';
    process.env.ENCRYPTION_MASTER_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

    const tenantBDoc = {
      id: 'doc-B',
      tenantId: 'tenant-B',
      title: 'Secret B',
      storageKey: 'tenants/tenant-B/docs/secret.pdf',
    };

    const rawBase = {
      document: {
        findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
          const andList = (where.AND as Array<Record<string, unknown>>) ?? [where];
          const id = andList.find((w) => 'id' in w)?.id;
          const tenantId = andList.find((w) => 'tenantId' in w)?.tenantId;
          return id === tenantBDoc.id && tenantId === tenantBDoc.tenantId ? tenantBDoc : null;
        }),
      },
      $extends: (ext: {
        query: {
          $allModels: {
            $allOperations: (p: {
              model: string;
              operation: string;
              args: unknown;
              query: (a: unknown) => Promise<unknown>;
            }) => Promise<unknown>;
          };
        };
      }) => {
        const handler = ext.query.$allModels.$allOperations;
        return new Proxy(
          {},
          {
            get(_t, prop: string) {
              const model = prop.charAt(0).toUpperCase() + prop.slice(1);
              return new Proxy(
                {},
                {
                  get(_m, op: string) {
                    return (args: unknown) =>
                      handler({
                        model,
                        operation: op,
                        args,
                        query: async () => (op === 'count' ? docsCount : null),
                      });
                  },
                },
              );
            },
          },
        );
      },
    };

    const scoped = createTenantScopedClient(rawBase as never);
    const usageMock = {
      getPeriodKey: () => '2026-12',
      resolveEffectiveLimits: () => ({
        monthlyReplies: 1000,
        maxDocuments: 2,
        maxNumbers: 1,
        dailySendCapPerNumber: 250,
      }),
      getTenantUsageSummary: vi.fn(async () => ({
        limits: {
          monthlyReplies: 1000,
          maxDocuments: 2,
          maxNumbers: 1,
          dailySendCapPerNumber: 250,
        },
        usage: {
          periodKey: '2026-12',
          aiRepliesUsed: 0,
          documentsCount: docsCount,
          numbersCount: 0,
          limitReachedNotifiedAt: null,
        },
      })),
    };

    const queuesMock = { enqueueKnowledgeIngestion: vi.fn(async () => undefined) };
    const service = new KnowledgeBaseService(
      { scoped, raw: rawBase } as never,
      queuesMock as never,
      usageMock as never,
    );

    return { service };
  }

  it('prevents Tenant A from deleting or re-indexing Tenant B documents', async () => {
    const { service } = makeService(0);

    await runWithTenantContext({ tenantId: 'tenant-A', role: 'CLIENT_OWNER' }, async () => {
      await expect(service.deleteDocument(actor, 'doc-B')).rejects.toThrow(NotFoundException);
      await expect(service.reindexDocument('doc-B')).rejects.toThrow(NotFoundException);
    });
  });

  it('blocks SSRF URLs and enforces maxDocuments quota', async () => {
    const { service } = makeService(2);

    await runWithTenantContext({ tenantId: 'tenant-A', role: 'CLIENT_OWNER' }, async () => {
      await expect(
        service.ingestUrl(actor, {
          url: 'http://127.0.0.1:4000/secret',
          crawlSitemap: false,
          maxPages: 1,
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.ingestUrl(actor, {
          url: 'https://8.8.8.8/pricing',
          crawlSitemap: false,
          maxPages: 1,
        }),
      ).rejects.toThrow(ForbiddenException);
    });
  });
});
