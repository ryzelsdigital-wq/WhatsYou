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
  encryptExistingChatData,
} from './client';
export {
  searchTenantKnowledgeChunks,
  encodeEmbedding,
  decodeEmbedding,
  type HybridSearchParams,
  type HybridSearchResult,
} from './vector-search';
export {
  Queue,
  Worker,
  QueueEvents,
  Job,
  DelayedError,
  UnrecoverableError,
  type ConnectionOptions,
  type JobsOptions,
  type QueueOptions,
  type WorkerOptions,
} from './runtime/queue';
export { MemoryRedis } from './runtime/memory-redis';
