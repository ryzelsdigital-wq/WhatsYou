import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { lastValueFrom, of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import {
  createTenantScopedClient,
  getTenantContext,
  runWithTenantContext,
  TenantScopeViolationError,
} from '@replymate/database';
import { RolesGuard } from '../src/common/guards/roles.guard';
import { TenantContextInterceptor } from '../src/common/interceptors/tenant-context.interceptor';
import { resetApiEnvCacheForTests } from '../src/config/env.schema';
import { UsageService } from '../src/modules/usage/usage.service';
import { TenantController } from '../src/modules/tenant/tenant.controller';

function makeExecutionContext(user: unknown, metadata: Record<string, unknown> = {}): ExecutionContext {
  const handler = () => {};
  class DummyController {}
  return {
    getHandler: () => handler,
    getClass: () => DummyController,
    switchToHttp: () => ({
      getRequest: () => ({ user }),
    }),
    _metadata: metadata,
  } as unknown as ExecutionContext;
}

describe('API RBAC, Tenant Context & Quota Isolation', () => {
  it('RolesGuard fails closed on unannotated routes and blocks tenant roles from SUPER_ADMIN routes', () => {
    const reflector = {
      getAllAndOverride: vi.fn((key: string) => {
        if (key === 'isPublic') return false;
        if (key === 'roles') return undefined;
        return undefined;
      }),
    } as unknown as Reflector;

    const guard = new RolesGuard(reflector);
    expect(() =>
      guard.canActivate(
        makeExecutionContext({ id: 'u1', role: 'CLIENT_OWNER', tenantId: 't1' }),
      ),
    ).toThrow(ForbiddenException);

    const adminReflector = {
      getAllAndOverride: vi.fn((key: string) => {
        if (key === 'isPublic') return false;
        if (key === 'roles') return ['SUPER_ADMIN'];
        return undefined;
      }),
    } as unknown as Reflector;

    const adminGuard = new RolesGuard(adminReflector);
    expect(() =>
      adminGuard.canActivate(
        makeExecutionContext({ id: 'u1', role: 'CLIENT_OWNER', tenantId: 't1' }),
      ),
    ).toThrow(ForbiddenException);

    expect(
      adminGuard.canActivate(
        makeExecutionContext({ id: 'sa1', role: 'SUPER_ADMIN', tenantId: null }),
      ),
    ).toBe(true);
  });

  it('TenantContextInterceptor binds AsyncLocalStorage strictly to authenticated user tenantId', async () => {
    const reflector = {
      getAllAndOverride: vi.fn(() => false),
    } as unknown as Reflector;
    const interceptor = new TenantContextInterceptor(reflector);

    let capturedCtx: ReturnType<typeof getTenantContext>;
    const obs = interceptor.intercept(
      makeExecutionContext({ id: 'u1', role: 'CLIENT_OWNER', tenantId: 'tenant-123' }),
      {
        handle: () => {
          capturedCtx = getTenantContext();
          return of('ok');
        },
      },
    );

    const res = await lastValueFrom(obs);
    expect(res).toBe('ok');
    expect(capturedCtx).toEqual({
      tenantId: 'tenant-123',
      userId: 'u1',
      role: 'CLIENT_OWNER',
      bypassTenantScope: false,
    });
  });

  it('UsageService blocks AI replies at limit and notifies the owner only once per month', async () => {
    resetApiEnvCacheForTests();
    process.env.DATABASE_URL = 'postgresql://user:pass@localhost:5432/test';
    process.env.REDIS_URL = 'redis://localhost:6379';
    process.env.JWT_ACCESS_SECRET = 'test-access-secret-1234567890';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-1234567890';
    process.env.ENCRYPTION_MASTER_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

    const state = {
      aiRepliesUsed: 1,
      limitReachedNotifiedAt: null as Date | null,
      notificationsCreated: 0,
    };

    const txMock = {
      tenant: {
        findUnique: vi.fn(async () => ({
          id: 'tenant-A',
          businessName: 'Alpha Bakery',
          overrideMonthlyReplies: 2,
          overrideMaxDocuments: null,
          overrideMaxNumbers: null,
          overrideDailySendCapPerNumber: null,
          plan: {
            monthlyReplies: 1000,
            maxDocuments: 15,
            maxNumbers: 1,
            dailySendCapPerNumber: 250,
          },
        })),
      },
      tenantUsage: {
        upsert: vi.fn(async () => ({
          id: 'usage-1',
          tenantId: 'tenant-A',
          periodKey: '2026-12',
          aiRepliesUsed: state.aiRepliesUsed,
          limitReachedNotifiedAt: state.limitReachedNotifiedAt,
        })),
        updateMany: vi.fn(async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
          if ('aiRepliesUsed' in where) {
            const lt = (where.aiRepliesUsed as { lt: number }).lt;
            if (state.aiRepliesUsed < lt) {
              state.aiRepliesUsed += 1;
              return { count: 1 };
            }
            return { count: 0 };
          }
          if ('limitReachedNotifiedAt' in where && where.limitReachedNotifiedAt === null) {
            if (state.limitReachedNotifiedAt === null) {
              state.limitReachedNotifiedAt = data.limitReachedNotifiedAt as Date;
              return { count: 1 };
            }
            return { count: 0 };
          }
          return { count: 0 };
        }),
        findUniqueOrThrow: vi.fn(async () => ({
          id: 'usage-1',
          tenantId: 'tenant-A',
          periodKey: '2026-12',
          aiRepliesUsed: state.aiRepliesUsed,
          limitReachedNotifiedAt: state.limitReachedNotifiedAt,
        })),
      },
      user: {
        findFirst: vi.fn(async () => ({
          id: 'owner-1',
          email: 'owner@alphabakery.test',
          name: 'Ali',
        })),
      },
      notification: {
        create: vi.fn(async () => {
          state.notificationsCreated += 1;
          return { id: 'notif-1' };
        }),
      },
    };

    const prismaMock = {
      raw: {
        $transaction: vi.fn(async (cb: (tx: typeof txMock) => Promise<unknown>) => cb(txMock)),
      },
    };
    const queuesMock = {
      enqueueEmail: vi.fn(async () => undefined),
    };

    const usageService = new UsageService(prismaMock as never, queuesMock as never);

    // 2nd reply (reaches 2/2) -> allowed
    const first = await usageService.checkAndConsumeReplyQuota('tenant-A');
    expect(first.allowed).toBe(true);
    expect(first.used).toBe(2);
    expect(first.remaining).toBe(0);

    // 3rd reply -> blocked AND triggers owner notification + email once
    const second = await usageService.checkAndConsumeReplyQuota('tenant-A');
    expect(second.allowed).toBe(false);
    expect(second.notifiedOwner).toBe(true);
    expect(state.notificationsCreated).toBe(1);
    expect(queuesMock.enqueueEmail).toHaveBeenCalledTimes(1);

    // 4th reply -> still blocked, does NOT spam duplicate notifications
    const third = await usageService.checkAndConsumeReplyQuota('tenant-A');
    expect(third.allowed).toBe(false);
    expect(third.notifiedOwner).toBe(false);
    expect(state.notificationsCreated).toBe(1);
    expect(queuesMock.enqueueEmail).toHaveBeenCalledTimes(1);
  });

  it('TenantController refuses cross-tenant notification access via Prisma tenant guard', async () => {
    const notifications = [
      { id: 'notif-B', tenantId: 'tenant-B', isRead: false, title: 'B', body: 'B', type: 'USAGE_LIMIT_REACHED', readAt: null, createdAt: new Date() },
    ];

    const rawBase = {
      notification: {
        findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
          const andList = (where.AND as Array<Record<string, unknown>>) ?? [where];
          const idMatch = andList.find((w) => 'id' in w)?.id;
          const tenantMatch = andList.find((w) => 'tenantId' in w)?.tenantId;
          return notifications.find((n) => n.id === idMatch && n.tenantId === tenantMatch) ?? null;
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
                        query: async () => null,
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
    const controller = new TenantController(
      { scoped, raw: rawBase } as never,
      {} as never,
    );

    // Without context -> throws TenantScopeViolationError
    await expect(controller.markRead('notif-B')).rejects.toThrow(TenantScopeViolationError);

    // Under tenant-A context -> cannot see tenant-B's notification
    await runWithTenantContext({ tenantId: 'tenant-A', role: 'CLIENT_OWNER' }, async () => {
      await expect(controller.markRead('notif-B')).rejects.toThrow('Notification not found.');
    });
  });
});
