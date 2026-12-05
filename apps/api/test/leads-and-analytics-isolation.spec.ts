import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { createTenantScopedClient, runWithTenantContext } from '@replymate/database';
import { resetApiEnvCacheForTests } from '../src/config/env.schema';
import { LeadsService } from '../src/modules/leads/leads.service';
import { SheetsService } from '../src/modules/sheets/sheets.service';

describe('Phase 5 Leads & Google Sheets Tenant Isolation', () => {
  const actorA = {
    id: 'owner-A',
    email: 'owner@a.test',
    name: 'Owner A',
    role: 'CLIENT_OWNER' as const,
    tenantId: 'tenant-A',
  };

  it('prevents Tenant A from viewing, updating, or downloading Tenant B leads and exports', async () => {
    resetApiEnvCacheForTests();
    process.env.DATABASE_URL = 'postgresql://u:p@localhost:5432/db';
    process.env.REDIS_URL = 'redis://localhost:6379';
    process.env.JWT_ACCESS_SECRET = 'test-access-secret-1234567890';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-1234567890';
    process.env.ENCRYPTION_MASTER_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

    const leadB = { id: 'lead-B', tenantId: 'tenant-B', phoneNumber: '923001111111' };
    const exportB = { id: 'exp-B', tenantId: 'tenant-B', status: 'COMPLETED', storageKey: 'k' };

    const rawBase = {
      lead: {
        findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
          const andList = (where.AND as Array<Record<string, unknown>>) ?? [where];
          const id = andList.find((w) => 'id' in w)?.id;
          const tenantId = andList.find((w) => 'tenantId' in w)?.tenantId;
          return id === leadB.id && tenantId === leadB.tenantId ? leadB : null;
        }),
      },
      exportJob: {
        findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
          const andList = (where.AND as Array<Record<string, unknown>>) ?? [where];
          const id = andList.find((w) => 'id' in w)?.id;
          const tenantId = andList.find((w) => 'tenantId' in w)?.tenantId;
          return id === exportB.id && tenantId === exportB.tenantId ? exportB : null;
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
                      handler({ model, operation: op, args, query: async () => null });
                  },
                },
              );
            },
          },
        );
      },
    };

    const scoped = createTenantScopedClient(rawBase as never);
    const service = new LeadsService(
      { scoped, raw: rawBase } as never,
      { enqueueSheetsSync: vi.fn(), enqueueLeadExport: vi.fn() } as never,
    );

    await runWithTenantContext({ tenantId: 'tenant-A', role: 'CLIENT_OWNER' }, async () => {
      await expect(service.getLead('lead-B')).rejects.toThrow(NotFoundException);
      await expect(service.updateLead(actorA, 'lead-B', { status: 'CONVERTED' })).rejects.toThrow(
        NotFoundException,
      );
      await expect(service.getExportFile('exp-B')).rejects.toThrow(NotFoundException);
    });
  });

  it('blocks Google Sheets config updates when plan disables Google Sheets', async () => {
    const rawBase = {
      tenant: {
        findUniqueOrThrow: vi.fn(async () => ({
          id: 'tenant-A',
          plan: { allowGoogleSheets: false },
        })),
      },
    };
    const sheetsService = new SheetsService(
      { scoped: rawBase, raw: rawBase } as never,
      {} as never,
    );

    await runWithTenantContext({ tenantId: 'tenant-A', role: 'CLIENT_OWNER' }, async () => {
      await expect(
        sheetsService.updateConfig(actorA, { spreadsheetId: 'sheet-123' }),
      ).rejects.toThrow(ForbiddenException);
    });
  });
});
