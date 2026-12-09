import { Prisma, PrismaClient } from '@prisma/client';
import { getTenantContext, TenantScopeViolationError } from './tenant-context';

/**
 * Tenant-owned models where tenantId is ALWAYS required and enforced.
 */
export const STRICT_TENANT_MODELS = new Set<string>([
  'TenantUsage',
  'InviteToken',
  'Notification',
  'TenantAiSettings',
  'WhatsAppSession',
  'WhatsAppAuthState',
  'WhatsAppContact',
  'WhatsAppDailyQuota',
  'Document',
  'DocumentChunk',
  'DocumentFaq',
  'UnansweredQuestion',
  'Lead',
  'Conversation',
  'Message',
  'LeadActivity',
  'AiUsageLog',
  'GoogleSheetIntegration',
  'ExportJob',
  'GuardEvent',
  'Flow',
  'FlowRun',
  'AnswerCache',
  'FlowFolder',
  'FlowNodeStat',
  'HandoffLog',
  'AssistantFaq',
  'AssistantImprovement',
  'ApiToken',
  'BillingTransaction',
]);

/**
 * Models that carry nullable tenantId (NULL exclusively for SUPER_ADMIN / platform logs)
 * and MUST still be tenant-scoped whenever a tenant context is active.
 */
export const HYBRID_TENANT_MODELS = new Set<string>([
  'User',
  'EmailOtp',
  'RefreshToken',
  'AuditLog',
]);

const READ_OPERATIONS = new Set([
  'findFirst',
  'findFirstOrThrow',
  'findMany',
  'count',
  'aggregate',
  'groupBy',
]);

const UNIQUE_READ_OPERATIONS = new Set(['findUnique', 'findUniqueOrThrow']);
const MUTATE_WHERE_OPERATIONS = new Set(['update', 'updateMany', 'updateManyAndReturn', 'delete', 'deleteMany']);

function toDelegateName(model: string): string {
  return model.charAt(0).toLowerCase() + model.slice(1);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Date);
}

function assertNoConflictingTenantField(
  node: unknown,
  expectedTenantId: string,
  fieldName = 'tenantId',
  contextLabel = 'query',
): void {
  if (!node) return;
  if (Array.isArray(node)) {
    for (const item of node) {
      assertNoConflictingTenantField(item, expectedTenantId, fieldName, contextLabel);
    }
    return;
  }
  if (!isPlainObject(node)) return;

  if (Object.prototype.hasOwnProperty.call(node, fieldName)) {
    const val = node[fieldName];
    if (typeof val === 'string' && val !== expectedTenantId) {
      throw new TenantScopeViolationError(
        `Cross-tenant ${contextLabel} blocked: ${fieldName} (${val}) does not match active tenant (${expectedTenantId}).`,
      );
    }
    if (val === null) {
      throw new TenantScopeViolationError(
        `Cross-tenant ${contextLabel} blocked: ${fieldName} cannot be null in tenant-scoped context.`,
      );
    }
  }

  for (const key of Object.keys(node)) {
    const val = node[key];
    if (key === 'AND' || key === 'OR' || key === 'NOT' || isPlainObject(val)) {
      assertNoConflictingTenantField(val, expectedTenantId, fieldName, contextLabel);
    }
  }
}

function hasScopedCompoundKey(
  where: Record<string, unknown> | undefined,
  expectedTenantId: string,
): boolean {
  if (!where) return false;
  for (const key of Object.keys(where)) {
    const val = where[key];
    if (key.includes('_') && isPlainObject(val) && val.tenantId === expectedTenantId) {
      return true;
    }
  }
  return false;
}

function injectWhereScope(
  where: Record<string, unknown> | undefined,
  expectedTenantId: string,
  fieldName = 'tenantId',
): Record<string, unknown> {
  assertNoConflictingTenantField(where, expectedTenantId, fieldName, 'where filter');
  if (!where || Object.keys(where).length === 0) {
    return { [fieldName]: expectedTenantId };
  }
  return {
    AND: [where, { [fieldName]: expectedTenantId }],
  };
}

function enforceCreateDataTenant(
  data: Record<string, unknown>,
  expectedTenantId: string,
): Record<string, unknown> {
  assertNoConflictingTenantField(data, expectedTenantId, 'tenantId', 'create payload');
  return { ...data, tenantId: expectedTenantId };
}

function enforceUpdateDataTenant(
  data: Record<string, unknown>,
  expectedTenantId: string,
): Record<string, unknown> {
  assertNoConflictingTenantField(data, expectedTenantId, 'tenantId', 'update payload');
  if ('tenantId' in data) {
    const copy = { ...data };
    delete copy.tenantId;
    return copy;
  }
  return data;
}

export function createTenantScopedClient(baseClient: PrismaClient) {
  return baseClient.$extends({
    name: 'replymate-tenant-guard',
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          const runQuery = query as (nextArgs: unknown) => Promise<unknown>;
          const ctx = getTenantContext();

          if (!ctx) {
            throw new TenantScopeViolationError(
              `Refused ${model}.${operation}: no active tenant context or platform bypass in AsyncLocalStorage.`,
            );
          }

          if (ctx.bypassTenantScope) {
            return runQuery(args);
          }

          const activeTenantId = ctx.tenantId;
          if (!activeTenantId) {
            throw new TenantScopeViolationError(
              `Refused ${model}.${operation}: tenant context has empty tenantId.`,
            );
          }

          // Catalog model: readable in tenant scope, mutations strictly forbidden
          if (model === 'Plan') {
            if (READ_OPERATIONS.has(operation) || UNIQUE_READ_OPERATIONS.has(operation)) {
              return runQuery(args);
            }
            throw new TenantScopeViolationError(
              `Refused ${model}.${operation}: tenant context cannot mutate platform plans.`,
            );
          }

          // Tenant root model: scoped to id === activeTenantId; create/delete forbidden
          if (model === 'Tenant') {
            const typedArgs = (args ?? {}) as Record<string, unknown>;
            if (UNIQUE_READ_OPERATIONS.has(operation)) {
              const delegate = (baseClient as unknown as Record<string, Record<string, (a: unknown) => Promise<unknown>>>)[
                toDelegateName(model)
              ];
              const mappedOp = operation === 'findUniqueOrThrow' ? 'findFirstOrThrow' : 'findFirst';
              const where = injectWhereScope(
                typedArgs.where as Record<string, unknown> | undefined,
                activeTenantId,
                'id',
              );
              return delegate![mappedOp]!({ ...typedArgs, where });
            }
            if (READ_OPERATIONS.has(operation)) {
              const where = injectWhereScope(
                typedArgs.where as Record<string, unknown> | undefined,
                activeTenantId,
                'id',
              );
              return runQuery({ ...typedArgs, where });
            }
            if (operation === 'update') {
              assertNoConflictingTenantField(
                typedArgs.where,
                activeTenantId,
                'id',
                'Tenant update',
              );
              return runQuery({
                ...typedArgs,
                where: { ...(typedArgs.where as Record<string, unknown>), id: activeTenantId },
              });
            }
            throw new TenantScopeViolationError(
              `Refused Tenant.${operation}: tenant context can only read or update its own Tenant record.`,
            );
          }

          const isTenantOwned =
            STRICT_TENANT_MODELS.has(model) || HYBRID_TENANT_MODELS.has(model);

          if (!isTenantOwned) {
            throw new TenantScopeViolationError(
              `Unregistered Prisma model "${model}" in tenant guard. Add it to STRICT_TENANT_MODELS or HYBRID_TENANT_MODELS.`,
            );
          }

          const typedArgs = (args ?? {}) as Record<string, unknown>;

          if (UNIQUE_READ_OPERATIONS.has(operation)) {
            const rawWhere = typedArgs.where as Record<string, unknown> | undefined;
            assertNoConflictingTenantField(rawWhere, activeTenantId, 'tenantId', 'where filter');
            if (hasScopedCompoundKey(rawWhere, activeTenantId)) {
              return runQuery(args);
            }
            const delegate = (baseClient as unknown as Record<string, Record<string, (a: unknown) => Promise<unknown>>>)[
              toDelegateName(model)
            ];
            const mappedOp = operation === 'findUniqueOrThrow' ? 'findFirstOrThrow' : 'findFirst';
            const where = injectWhereScope(rawWhere, activeTenantId);
            return delegate![mappedOp]!({ ...typedArgs, where });
          }

          if (READ_OPERATIONS.has(operation)) {
            const where = injectWhereScope(
              typedArgs.where as Record<string, unknown> | undefined,
              activeTenantId,
            );
            return runQuery({ ...typedArgs, where });
          }

          if (operation === 'create') {
            const data = enforceCreateDataTenant(
              (typedArgs.data ?? {}) as Record<string, unknown>,
              activeTenantId,
            );
            return runQuery({ ...typedArgs, data });
          }

          if (operation === 'createMany' || (operation as string) === 'createManyAndReturn') {
            const rawData = typedArgs.data;
            const list = Array.isArray(rawData) ? rawData : [rawData];
            const data = list.map((item) =>
              enforceCreateDataTenant((item ?? {}) as Record<string, unknown>, activeTenantId),
            );
            return runQuery({ ...typedArgs, data: Array.isArray(rawData) ? data : data[0] });
          }

          if (MUTATE_WHERE_OPERATIONS.has(operation)) {
            const rawWhere = (typedArgs.where ?? {}) as Record<string, unknown>;
            assertNoConflictingTenantField(rawWhere, activeTenantId, 'tenantId', operation);

            const scopedWhere =
              operation === 'update' || operation === 'delete'
                ? ({ ...rawWhere, tenantId: activeTenantId } as Prisma.JsonObject)
                : injectWhereScope(rawWhere, activeTenantId);

            if (operation === 'delete' || operation === 'deleteMany') {
              return runQuery({ ...typedArgs, where: scopedWhere });
            }

            const data = enforceUpdateDataTenant(
              (typedArgs.data ?? {}) as Record<string, unknown>,
              activeTenantId,
            );
            return runQuery({ ...typedArgs, where: scopedWhere, data });
          }

          if (operation === 'upsert') {
            const rawWhere = (typedArgs.where ?? {}) as Record<string, unknown>;
            assertNoConflictingTenantField(rawWhere, activeTenantId, 'tenantId', 'upsert where');
            const create = enforceCreateDataTenant(
              (typedArgs.create ?? {}) as Record<string, unknown>,
              activeTenantId,
            );
            const update = enforceUpdateDataTenant(
              (typedArgs.update ?? {}) as Record<string, unknown>,
              activeTenantId,
            );
            return runQuery({
              ...typedArgs,
              where: { ...rawWhere, tenantId: activeTenantId },
              create,
              update,
            });
          }

          throw new TenantScopeViolationError(
            `Operation ${model}.${operation} is not explicitly permitted by the tenant guard.`,
          );
        },
      },
    },
  });
}

export type TenantScopedPrismaClient = ReturnType<typeof createTenantScopedClient>;
