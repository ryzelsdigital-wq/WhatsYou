import { AsyncLocalStorage } from 'node:async_hooks';

export interface TenantContext {
  tenantId: string | null;
  userId?: string | null;
  role?: 'SUPER_ADMIN' | 'CLIENT_OWNER' | 'CLIENT_AGENT' | 'SYSTEM_WORKER';
  bypassTenantScope?: boolean;
}

export class TenantScopeViolationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TenantScopeViolationError';
  }
}

const tenantStorage = new AsyncLocalStorage<TenantContext>();

export function getTenantContext(): TenantContext | undefined {
  return tenantStorage.getStore();
}

export function requireTenantId(): string {
  const ctx = tenantStorage.getStore();
  if (!ctx || !ctx.tenantId) {
    throw new TenantScopeViolationError(
      'Missing active tenantId in AsyncLocalStorage context for tenant-scoped operation.',
    );
  }
  return ctx.tenantId;
}

/**
 * Executes a callback under a strict single-tenant AsyncLocalStorage scope.
 */
export function runWithTenantContext<T>(
  ctx: { tenantId: string; userId?: string | null; role?: TenantContext['role'] },
  fn: () => T,
): T {
  if (!ctx.tenantId) {
    throw new TenantScopeViolationError('runWithTenantContext requires a non-empty tenantId.');
  }
  return tenantStorage.run(
    {
      tenantId: ctx.tenantId,
      userId: ctx.userId ?? null,
      role: ctx.role ?? 'SYSTEM_WORKER',
      bypassTenantScope: false,
    },
    fn,
  );
}

/**
 * Explicitly bypasses automatic tenant filtering for platform-level SUPER_ADMIN or
 * pre-authentication lookups. Never invoke inside tenant-scoped routes without guard checks.
 */
export function runWithoutTenantScope<T>(
  ctx: { userId?: string | null; role?: TenantContext['role'] },
  fn: () => T,
): T {
  return tenantStorage.run(
    {
      tenantId: null,
      userId: ctx.userId ?? null,
      role: ctx.role ?? 'SUPER_ADMIN',
      bypassTenantScope: true,
    },
    fn,
  );
}
