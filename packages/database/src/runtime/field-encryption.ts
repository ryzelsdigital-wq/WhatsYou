/**
 * Encryption at rest for chat content. Customer messages and anything derived
 * from them are stored as AES-256-GCM ciphertext, so the database itself
 * (phpMyAdmin, backups, dumps) never holds readable chats. Values are encrypted
 * on write and decrypted on read by a Prisma client extension (see client.ts),
 * so application code keeps working with plain strings.
 *
 * The key is derived from ENCRYPTION_MASTER_KEY. Changing that key makes
 * existing chats unreadable, so it must stay the same for the life of the data.
 */
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { Prisma } from '@prisma/client';

const PREFIX = 'enc:v1:';
const JSON_MARKER = '__enc';

/** Text columns holding chat content, per Prisma model. */
export const ENCRYPTED_STRING_FIELDS: Record<string, readonly string[]> = {
  Message: ['content', 'transcript'],
  Conversation: ['lastMessagePreview', 'handoffReason'],
  Lead: ['summary', 'notes'],
  FlowRun: ['vars'],
  AnswerCache: ['question', 'answer'],
  UnansweredQuestion: ['questionText'],
  Notification: ['body'],
  HandoffLog: ['reason', 'question'],
};

/** JSON columns holding chat content (job payloads and results). */
export const ENCRYPTED_JSON_FIELDS: Record<string, readonly string[]> = {
  QueueJob: ['data', 'result'],
};

let cachedKey: Buffer | null | undefined;
function getKey(): Buffer | null {
  if (cachedKey !== undefined) return cachedKey;
  const master = process.env.ENCRYPTION_MASTER_KEY?.trim();
  if (!master || !/^[0-9a-fA-F]{64}$/.test(master)) {
    cachedKey = null; // Not configured (local tests); values stay as-is
    return cachedKey;
  }
  cachedKey = Buffer.from(
    hkdfSync('sha256', Buffer.from(master, 'hex'), Buffer.from('replymate'), Buffer.from('chat-at-rest-v1'), 32),
  );
  return cachedKey;
}

export function isEncryptedValue(value: unknown): boolean {
  return typeof value === 'string' && value.startsWith(PREFIX);
}

export function encryptText(plain: string): string {
  const key = getKey();
  if (!key || plain.startsWith(PREFIX)) return plain;
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), ct]).toString('base64');
}

export function decryptText(value: string): string {
  if (!value.startsWith(PREFIX)) return value;
  const key = getKey();
  if (!key) return value;
  const raw = Buffer.from(value.slice(PREFIX.length), 'base64');
  const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
}

function isPrismaNull(value: unknown): boolean {
  return value === Prisma.JsonNull || value === Prisma.DbNull || value === Prisma.AnyNull;
}

function encryptStringInput(value: unknown): unknown {
  if (typeof value === 'string') return encryptText(value);
  if (value && typeof value === 'object' && 'set' in value && typeof (value as { set: unknown }).set === 'string') {
    return { set: encryptText((value as { set: string }).set) };
  }
  return value;
}

function encryptJsonInput(value: unknown): unknown {
  if (value === undefined || value === null || isPrismaNull(value) || !getKey()) return value;
  return { [JSON_MARKER]: encryptText(JSON.stringify(value)) };
}

function encryptData(model: string, data: unknown): unknown {
  if (!data || typeof data !== 'object') return data;
  if (Array.isArray(data)) return data.map((d) => encryptData(model, d));
  const out: Record<string, unknown> = { ...(data as Record<string, unknown>) };
  for (const field of ENCRYPTED_STRING_FIELDS[model] ?? []) {
    if (field in out) out[field] = encryptStringInput(out[field]);
  }
  for (const field of ENCRYPTED_JSON_FIELDS[model] ?? []) {
    if (field in out) out[field] = encryptJsonInput(out[field]);
  }
  return out;
}

/** Encrypts chat fields in the arguments of a write operation. */
export function encryptWriteArgs(model: string, operation: string, args: unknown): unknown {
  if (!(model in ENCRYPTED_STRING_FIELDS) && !(model in ENCRYPTED_JSON_FIELDS)) return args;
  if (!args || typeof args !== 'object') return args;
  const a = { ...(args as Record<string, unknown>) };
  switch (operation) {
    case 'create':
    case 'createMany':
    case 'createManyAndReturn':
    case 'update':
    case 'updateMany':
    case 'updateManyAndReturn':
      if ('data' in a) a.data = encryptData(model, a.data);
      break;
    case 'upsert':
      if ('create' in a) a.create = encryptData(model, a.create);
      if ('update' in a) a.update = encryptData(model, a.update);
      break;
    default:
      break;
  }
  return a;
}

/** Recursively decrypts encrypted strings and JSON wrappers in a query result. */
export function decryptDeep(value: unknown): unknown {
  if (typeof value === 'string') {
    if (!value.startsWith(PREFIX)) return value;
    try {
      return decryptText(value);
    } catch {
      return value;
    }
  }
  if (!value || typeof value !== 'object') return value;
  if (value instanceof Date || value instanceof Uint8Array || Buffer.isBuffer(value)) return value;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) value[i] = decryptDeep(value[i]);
    return value;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj);
  if (keys.length === 1 && keys[0] === JSON_MARKER && typeof obj[JSON_MARKER] === 'string') {
    try {
      return JSON.parse(decryptText(obj[JSON_MARKER] as string));
    } catch {
      return value;
    }
  }
  // Only walk plain objects (skip Decimal and other class instances)
  const proto = Object.getPrototypeOf(obj);
  if (proto !== Object.prototype && proto !== null) return value;
  for (const k of keys) obj[k] = decryptDeep(obj[k]);
  return obj;
}
