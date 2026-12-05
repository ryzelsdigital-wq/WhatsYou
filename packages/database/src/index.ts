export * from '@prisma/client';
export {
  getTenantContext,
  requireTenantId,
  runWithTenantContext,
  runWithoutTenantScope,
  TenantScopeViolationError,
  type TenantContext,
} from './tenant-context';
export {
  createTenantScopedClient,
  STRICT_TENANT_MODELS,
  HYBRID_TENANT_MODELS,
  type TenantScopedPrismaClient,
} from './tenant-guard';
export {
  getRawPrismaClient,
  getTenantPrismaClient,
  disconnectPrisma,
} from './client';
export {
  searchTenantKnowledgeChunks,
  type HybridSearchParams,
  type HybridSearchResult,
} from './vector-search';
