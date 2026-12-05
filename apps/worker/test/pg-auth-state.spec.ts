import { describe, expect, it, vi } from 'vitest';
import { clearPgAuthState, createPgAuthState } from '../src/whatsapp/pg-auth-state';

const TEST_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

describe('PgAuthState Encrypted Baileys Storage', () => {
  it('stores and restores encrypted Baileys creds and Signal keys with Buffer integrity', async () => {
    const store = new Map<string, {
      tenantId: string;
      sessionId: string;
      keyType: string;
      keyId: string;
      encryptedData: string;
      iv: string;
      authTag: string;
    }>();

    const makeKey = (tenantId: string, keyType: string, keyId: string) =>
      `${tenantId}:${keyType}:${keyId}`;

    const prismaMock = {
      whatsAppAuthState: {
        findUnique: vi.fn(async ({ where }: { where: { tenantId_keyType_keyId: { tenantId: string; keyType: string; keyId: string } } }) => {
          const { tenantId, keyType, keyId } = where.tenantId_keyType_keyId;
          return store.get(makeKey(tenantId, keyType, keyId)) ?? null;
        }),
        findMany: vi.fn(async ({ where }: { where: { tenantId: string; keyType: string; keyId: { in: string[] } } }) => {
          const out = [];
          for (const id of where.keyId.in) {
            const row = store.get(makeKey(where.tenantId, where.keyType, id));
            if (row) out.push(row);
          }
          return out;
        }),
        upsert: vi.fn(async ({ where, create, update }: {
          where: { tenantId_keyType_keyId: { tenantId: string; keyType: string; keyId: string } };
          create: { tenantId: string; sessionId: string; keyType: string; keyId: string; encryptedData: string; iv: string; authTag: string };
          update: { sessionId: string; encryptedData: string; iv: string; authTag: string };
        }) => {
          const { tenantId, keyType, keyId } = where.tenantId_keyType_keyId;
          const k = makeKey(tenantId, keyType, keyId);
          const next = store.has(k) ? { ...store.get(k)!, ...update } : create;
          store.set(k, next);
          return next;
        }),
        deleteMany: vi.fn(async ({ where }: { where: { tenantId: string; keyType?: string; keyId?: string } }) => {
          let count = 0;
          for (const [k, v] of store.entries()) {
            if (
              v.tenantId === where.tenantId &&
              (!where.keyType || v.keyType === where.keyType) &&
              (!where.keyId || v.keyId === where.keyId)
            ) {
              store.delete(k);
              count += 1;
            }
          }
          return { count };
        }),
      },
    };

    const firstInit = await createPgAuthState(prismaMock as never, 'tenant-1', 'sess-1', TEST_KEY);
    await firstInit.saveCreds();
    await firstInit.state.keys.set({
      'pre-key': {
        '1': {
          private: Buffer.from('secret-prekey-bytes-32-chars-ok!'),
          public: Buffer.from('public-prekey-bytes-32-chars-ok!'),
        },
      },
    });

    // Verify encrypted ciphertext does not leak plaintext fields
    const savedCreds = store.get('tenant-1:creds:default');
    expect(savedCreds).toBeDefined();
    expect(savedCreds?.encryptedData).not.toContain('noiseKey');

    // Re-initialize from Postgres -> Buffer types & keys restore accurately
    const restored = await createPgAuthState(prismaMock as never, 'tenant-1', 'sess-1', TEST_KEY);
    expect(Buffer.isBuffer(restored.state.creds.noiseKey.private)).toBe(true);
    expect(restored.state.creds.advSecretKey).toBe(firstInit.state.creds.advSecretKey);

    const fetchedKeys = await restored.state.keys.get('pre-key', ['1']);
    expect(Buffer.isBuffer(fetchedKeys['1']?.private)).toBe(true);
    expect(Buffer.from(fetchedKeys['1']!.private).toString('utf8')).toBe(
      'secret-prekey-bytes-32-chars-ok!',
    );

    // Clear on logout
    await clearPgAuthState(prismaMock as never, 'tenant-1');
    expect(store.size).toBe(0);
  });
});
