import { PrismaClient } from '@prisma/client';
import { createTenantScopedClient, TenantScopedPrismaClient } from './tenant-guard';
import {
  decryptDeep,
  encryptWriteArgs,
  ENCRYPTED_STRING_FIELDS,
} from './runtime/field-encryption';

declare global {
  // eslint-disable-next-line no-var
  var __replymateRawPrisma: PrismaClient | undefined;
  // eslint-disable-next-line no-var
  var __replymateTenantPrisma: TenantScopedPrismaClient | undefined;
}

export function getRawPrismaClient(): PrismaClient {
  if (!globalThis.__replymateRawPrisma) {
    const base = new PrismaClient({
      log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
    });
    // Chat content is encrypted at rest: encrypt on write, decrypt on read
    globalThis.__replymateRawPrisma = base.$extends({
      query: {
        $allModels: {
          async $allOperations({ model, operation, args, query }) {
            const result = await query(encryptWriteArgs(model, operation, args) as typeof args);
            return decryptDeep(result) as typeof result;
          },
        },
      },
    }) as unknown as PrismaClient;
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

/**
 * Encrypts chat content that was stored before encryption at rest was enabled.
 * Idempotent; processes rows in small batches.
 */
export async function encryptExistingChatData(): Promise<number> {
  if (!/^[0-9a-fA-F]{64}$/.test(process.env.ENCRYPTION_MASTER_KEY?.trim() ?? '')) return 0;
  const prisma = getRawPrismaClient() as unknown as Record<
    string,
    {
      findMany(args: unknown): Promise<Array<Record<string, unknown>>>;
      update(args: unknown): Promise<unknown>;
    }
  >;
  let total = 0;
  for (const [model, fields] of Object.entries(ENCRYPTED_STRING_FIELDS)) {
    const delegate = prisma[model.charAt(0).toLowerCase() + model.slice(1)];
    if (!delegate) continue;
    for (const field of fields) {
      for (;;) {
        const rows = await delegate.findMany({
          // contains '' matches every non-null value
          where: { AND: [{ [field]: { contains: '' } }, { NOT: { [field]: { startsWith: 'enc:v1:' } } }] },
          select: { id: true, [field]: true },
          take: 200,
        });
        if (rows.length === 0) break;
        for (const row of rows) {
          // Reads come back decrypted; writing the value back stores it encrypted
          await delegate.update({ where: { id: row.id }, data: { [field]: row[field] } });
        }
        total += rows.length;
        if (rows.length < 200) break;
      }
    }
  }
  return total;
}
