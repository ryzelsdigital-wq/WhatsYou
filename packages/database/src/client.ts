import { PrismaClient } from '@prisma/client';
import { createTenantScopedClient, TenantScopedPrismaClient } from './tenant-guard';

declare global {
  // eslint-disable-next-line no-var
  var __replymateRawPrisma: PrismaClient | undefined;
  // eslint-disable-next-line no-var
  var __replymateTenantPrisma: TenantScopedPrismaClient | undefined;
}

export function getRawPrismaClient(): PrismaClient {
  if (!globalThis.__replymateRawPrisma) {
    globalThis.__replymateRawPrisma = new PrismaClient({
      log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
    });
  }
  return globalThis.__replymateRawPrisma;
}

export function getTenantPrismaClient(): TenantScopedPrismaClient {
  if (!globalThis.__replymateTenantPrisma) {
    globalThis.__replymateTenantPrisma = createTenantScopedClient(getRawPrismaClient());
  }
  return globalThis.__replymateTenantPrisma;
}

export async function disconnectPrisma(): Promise<void> {
  if (globalThis.__replymateRawPrisma) {
    await globalThis.__replymateRawPrisma.$disconnect();
    globalThis.__replymateRawPrisma = undefined;
    globalThis.__replymateTenantPrisma = undefined;
  }
}
