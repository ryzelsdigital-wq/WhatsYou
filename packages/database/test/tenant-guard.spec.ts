import { describe, expect, it, vi } from 'vitest';
import {
  createTenantScopedClient,
  runWithoutTenantScope,
  runWithTenantContext,
  TenantScopeViolationError,
} from '../src';

function createMockPrismaBase() {
  const calls: Array<{ delegate: string; operation: string; args: unknown }> = [];

  const makeDelegate = (delegateName: string) => ({
    findFirst: vi.fn(async (args: unknown) => {
      calls.push({ delegate: delegateName, operation: 'findFirst', args });
      return { mocked: true, args };
    }),
    findFirstOrThrow: vi.fn(async (args: unknown) => {
      calls.push({ delegate: delegateName, operation: 'findFirstOrThrow', args });
      return { mocked: true, args };
    }),
  });

  const base = {
    lead: makeDelegate('lead'),
    user: makeDelegate('user'),
    tenant: makeDelegate('tenant'),
    $extends: (ext: {
      query: {
        $allModels: {
          $allOperations: (params: {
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
          get(_target, modelProp: string) {
            const modelName = modelProp.charAt(0).toUpperCase() + modelProp.slice(1);
            return new Proxy(
              {},
              {
                get(_mTarget, opProp: string) {
                  return async (args: unknown) =>
                    handler({
                      model: modelName,
                      operation: opProp,
                      args,
                      query: async (nextArgs: unknown) => {
                        calls.push({ delegate: modelProp, operation: opProp, args: nextArgs });
                        return { mocked: true, args: nextArgs };
                      },
                    });
                },
              },
            );
          },
        },
      );
    },
  };

  return { base, calls };
}

describe('Prisma Multi-Tenancy Guard', () => {
  it('fails closed when no tenant context is active', async () => {
    const { base } = createMockPrismaBase();
    const scoped = createTenantScopedClient(base as never) as unknown as {
      lead: { findMany: (args?: unknown) => Promise<unknown> };
    };

    await expect(scoped.lead.findMany({})).rejects.toThrow(TenantScopeViolationError);
  });

  it('automatically injects tenantId on findMany, count, and create', async () => {
    const { base, calls } = createMockPrismaBase();
    const scoped = createTenantScopedClient(base as never) as unknown as {
      lead: {
        findMany: (args?: unknown) => Promise<unknown>;
        count: (args?: unknown) => Promise<unknown>;
        create: (args: unknown) => Promise<unknown>;
      };
    };

    await runWithTenantContext({ tenantId: 'tenant-A', role: 'CLIENT_OWNER' }, async () => {
      await scoped.lead.findMany({ where: { status: 'NEW' } });
      await scoped.lead.count({});
      await scoped.lead.create({ data: { phoneNumber: '+923001112233' } });
    });

    expect(calls[0]?.args).toEqual({
      where: { AND: [{ status: 'NEW' }, { tenantId: 'tenant-A' }] },
    });
    expect(calls[1]?.args).toEqual({
      where: { tenantId: 'tenant-A' },
    });
    expect(calls[2]?.args).toEqual({
      data: { phoneNumber: '+923001112233', tenantId: 'tenant-A' },
    });
  });

  it('converts findUnique into findFirst with tenantId isolation', async () => {
    const { base, calls } = createMockPrismaBase();
    const scoped = createTenantScopedClient(base as never) as unknown as {
      user: { findUnique: (args: unknown) => Promise<unknown> };
    };

    await runWithTenantContext({ tenantId: 'tenant-A', role: 'CLIENT_OWNER' }, async () => {
      await scoped.user.findUnique({ where: { id: 'user-123' } });
    });

    expect(calls[0]).toEqual({
      delegate: 'user',
      operation: 'findFirst',
      args: { where: { AND: [{ id: 'user-123' }, { tenantId: 'tenant-A' }] } },
    });
  });

  it('supports compound unique findUnique when tenantId matches and blocks cross-tenant compound keys', async () => {
    const { base, calls } = createMockPrismaBase();
    const scoped = createTenantScopedClient(base as never) as unknown as {
      whatsAppDailyQuota: { findUnique: (args: unknown) => Promise<unknown> };
    };

    await runWithTenantContext({ tenantId: 'tenant-A', role: 'CLIENT_OWNER' }, async () => {
      await scoped.whatsAppDailyQuota.findUnique({
        where: {
          tenantId_phoneNumber_dateKey: {
            tenantId: 'tenant-A',
            phoneNumber: '923001112233',
            dateKey: '2026-12-03',
          },
        },
      });

      await expect(
        scoped.whatsAppDailyQuota.findUnique({
          where: {
            tenantId_phoneNumber_dateKey: {
              tenantId: 'tenant-B',
              phoneNumber: '923001112233',
              dateKey: '2026-12-03',
            },
          },
        }),
      ).rejects.toThrow(TenantScopeViolationError);
    });

    expect(calls[0]).toEqual({
      delegate: 'whatsAppDailyQuota',
      operation: 'findUnique',
      args: {
        where: {
          tenantId_phoneNumber_dateKey: {
            tenantId: 'tenant-A',
            phoneNumber: '923001112233',
            dateKey: '2026-12-03',
          },
        },
      },
    });
  });

  it('blocks cross-tenant access attempts in where filters (including nested OR) and create data', async () => {
    const { base } = createMockPrismaBase();
    const scoped = createTenantScopedClient(base as never) as unknown as {
      lead: {
        findMany: (args: unknown) => Promise<unknown>;
        create: (args: unknown) => Promise<unknown>;
        update: (args: unknown) => Promise<unknown>;
      };
    };

    await runWithTenantContext({ tenantId: 'tenant-A', role: 'CLIENT_OWNER' }, async () => {
      await expect(
        scoped.lead.findMany({ where: { tenantId: 'tenant-B' } }),
      ).rejects.toThrow(TenantScopeViolationError);

      await expect(
        scoped.lead.findMany({
          where: { OR: [{ status: 'NEW' }, { tenantId: 'tenant-B' }] },
        }),
      ).rejects.toThrow(TenantScopeViolationError);

      await expect(
        scoped.lead.create({ data: { tenantId: 'tenant-B', phoneNumber: '+123' } }),
      ).rejects.toThrow(TenantScopeViolationError);

      await expect(
        scoped.lead.update({
          where: { id: 'lead-1' },
          data: { tenantId: 'tenant-B', name: 'Hijacked' },
        }),
      ).rejects.toThrow(TenantScopeViolationError);
    });
  });

  it('restricts Tenant root queries to own id and blocks Plan writes in tenant scope', async () => {
    const { base, calls } = createMockPrismaBase();
    const scoped = createTenantScopedClient(base as never) as unknown as {
      tenant: {
        findUnique: (args: unknown) => Promise<unknown>;
        create: (args: unknown) => Promise<unknown>;
      };
      plan: {
        findMany: (args?: unknown) => Promise<unknown>;
        update: (args: unknown) => Promise<unknown>;
      };
    };

    await runWithTenantContext({ tenantId: 'tenant-A', role: 'CLIENT_OWNER' }, async () => {
      await scoped.tenant.findUnique({ where: { id: 'tenant-A' } });
      await expect(
        scoped.tenant.findUnique({ where: { id: 'tenant-B' } }),
      ).rejects.toThrow(TenantScopeViolationError);
      await expect(
        scoped.tenant.create({ data: { name: 'Rogue' } }),
      ).rejects.toThrow(TenantScopeViolationError);

      await scoped.plan.findMany({});
      await expect(
        scoped.plan.update({ where: { id: 'p1' }, data: { monthlyReplies: 999999 } }),
      ).rejects.toThrow(TenantScopeViolationError);
    });

    expect(calls[0]).toEqual({
      delegate: 'tenant',
      operation: 'findFirst',
      args: { where: { AND: [{ id: 'tenant-A' }, { id: 'tenant-A' }] } },
    });
  });

  it('allows platform operations only when runWithoutTenantScope is explicitly used', async () => {
    const { base, calls } = createMockPrismaBase();
    const scoped = createTenantScopedClient(base as never) as unknown as {
      tenant: { findMany: (args?: unknown) => Promise<unknown> };
    };

    await runWithoutTenantScope({ userId: 'super-1', role: 'SUPER_ADMIN' }, async () => {
      await scoped.tenant.findMany({});
    });

    expect(calls[0]).toEqual({
      delegate: 'tenant',
      operation: 'findMany',
      args: {},
    });
  });
});
