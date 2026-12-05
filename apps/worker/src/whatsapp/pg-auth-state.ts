import {
  AuthenticationCreds,
  AuthenticationState,
  BufferJSON,
  initAuthCreds,
  proto,
  SignalDataSet,
  SignalDataTypeMap,
} from '@whiskeysockets/baileys';
import { decryptAes256Gcm, encryptAes256Gcm } from '@replymate/core';
import { PrismaClient } from '@replymate/database';

/**
 * Serializes and encrypts Baileys authentication credentials & Signal keys inside PostgreSQL.
 * Zero auth files are written to local disk.
 */
export async function createPgAuthState(
  prisma: PrismaClient,
  tenantId: string,
  sessionId: string,
  masterKeyHex: string,
): Promise<{
  state: AuthenticationState;
  saveCreds: () => Promise<void>;
}> {
  let writeChain = Promise.resolve();
  const enqueueWrite = <T>(fn: () => Promise<T>): Promise<T> => {
    const next = writeChain.then(fn, fn);
    writeChain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  };

  const readRecord = async <T>(keyType: string, keyId: string): Promise<T | null> => {
    const row = await prisma.whatsAppAuthState.findUnique({
      where: {
        tenantId_keyType_keyId: { tenantId, keyType, keyId },
      },
    });
    if (!row) return null;

    const jsonStr = decryptAes256Gcm(
      {
        ciphertext: row.encryptedData,
        iv: row.iv,
        authTag: row.authTag,
      },
      masterKeyHex,
    );
    return JSON.parse(jsonStr, BufferJSON.reviver) as T;
  };

  const writeRecord = async (keyType: string, keyId: string, value: unknown): Promise<void> => {
    if (value === null || value === undefined) {
      await prisma.whatsAppAuthState.deleteMany({
        where: { tenantId, keyType, keyId },
      });
      return;
    }

    const serialized = JSON.stringify(value, BufferJSON.replacer);
    const encrypted = encryptAes256Gcm(serialized, masterKeyHex);

    await prisma.whatsAppAuthState.upsert({
      where: {
        tenantId_keyType_keyId: { tenantId, keyType, keyId },
      },
      create: {
        tenantId,
        sessionId,
        keyType,
        keyId,
        encryptedData: encrypted.ciphertext,
        iv: encrypted.iv,
        authTag: encrypted.authTag,
      },
      update: {
        sessionId,
        encryptedData: encrypted.ciphertext,
        iv: encrypted.iv,
        authTag: encrypted.authTag,
      },
    });
  };

  const existingCreds = await readRecord<AuthenticationCreds>('creds', 'default');
  const creds: AuthenticationCreds = existingCreds ?? initAuthCreds();

  return {
    state: {
      creds,
      keys: {
        get: async <T extends keyof SignalDataTypeMap>(type: T, ids: string[]) => {
          const result: { [id: string]: SignalDataTypeMap[T] } = {};
          if (ids.length === 0) return result;

          const rows = await prisma.whatsAppAuthState.findMany({
            where: {
              tenantId,
              keyType: type,
              keyId: { in: ids },
            },
          });

          for (const row of rows) {
            const rawJson = decryptAes256Gcm(
              {
                ciphertext: row.encryptedData,
                iv: row.iv,
                authTag: row.authTag,
              },
              masterKeyHex,
            );
            let parsed = JSON.parse(rawJson, BufferJSON.reviver) as SignalDataTypeMap[T];
            if (type === 'app-state-sync-key' && parsed) {
              parsed = proto.Message.AppStateSyncKeyData.fromObject(
                parsed as Record<string, unknown>,
              ) as unknown as SignalDataTypeMap[T];
            }
            result[row.keyId] = parsed;
          }

          return result;
        },

        set: async (data: SignalDataSet) => {
          await enqueueWrite(async () => {
            const ops: Array<() => Promise<void>> = [];
            for (const category of Object.keys(data) as Array<keyof SignalDataSet>) {
              const bucket = data[category];
              if (!bucket) continue;
              for (const id of Object.keys(bucket)) {
                const value = bucket[id];
                ops.push(() => writeRecord(category, id, value));
              }
            }
            await Promise.all(ops.map((op) => op()));
          });
        },
      },
    },
    saveCreds: async () => {
      await enqueueWrite(() => writeRecord('creds', 'default', creds));
    },
  };
}

export async function clearPgAuthState(prisma: PrismaClient, tenantId: string): Promise<void> {
  await prisma.whatsAppAuthState.deleteMany({
    where: { tenantId },
  });
}
