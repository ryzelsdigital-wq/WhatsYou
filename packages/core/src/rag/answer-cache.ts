import { decodeEmbedding, encodeEmbedding, type PrismaClient } from '@replymate/database';

/**
 * Answer memory: confident, knowledge-based answers are saved per business and reused
 * when another customer asks a very similar question in the same language, skipping
 * the main AI call. Questions and answers are encrypted at rest (field encryption).
 */

/** How similar a new question must be to reuse a saved answer (cosine, 0..1). */
export const ANSWER_CACHE_SIMILARITY = 0.93;
const MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_ENTRIES = 1000;
const SCAN_LIMIT = 600;

function unit(vec: ArrayLike<number>): Float32Array {
  const out = new Float32Array(vec.length);
  let norm = 0;
  for (let i = 0; i < vec.length; i++) norm += (vec[i] ?? 0) ** 2;
  norm = Math.sqrt(norm) || 1;
  for (let i = 0; i < vec.length; i++) out[i] = (vec[i] ?? 0) / norm;
  return out;
}

export function cosine(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length !== b.length || a.length === 0) return 0;
  const ua = unit(a);
  const ub = unit(b);
  let dot = 0;
  for (let i = 0; i < ua.length; i++) dot += ua[i]! * ub[i]!;
  return dot;
}

export async function findCachedAnswer(
  prisma: PrismaClient,
  params: { tenantId: string; vector: number[]; language: string; embedModel: string; now?: Date },
): Promise<{ id: string; messages: string[]; similarity: number } | null> {
  const now = params.now ?? new Date();
  const rows = await prisma.answerCache.findMany({
    where: {
      tenantId: params.tenantId,
      language: params.language,
      embedModel: params.embedModel,
      createdAt: { gte: new Date(now.getTime() - MAX_AGE_MS) },
    },
    select: { id: true, embedding: true },
    orderBy: { createdAt: 'desc' },
    take: SCAN_LIMIT,
  });

  let best: { id: string; similarity: number } | null = null;
  for (const row of rows) {
    const sim = cosine(params.vector, decodeEmbedding(row.embedding));
    if (sim >= ANSWER_CACHE_SIMILARITY && (!best || sim > best.similarity)) best = { id: row.id, similarity: sim };
  }
  if (!best) return null;

  const hit = await prisma.answerCache.update({
    where: { id: best.id },
    data: { hits: { increment: 1 }, lastUsedAt: now },
    select: { answer: true },
  });
  try {
    const messages = JSON.parse(hit.answer) as unknown;
    if (Array.isArray(messages) && messages.every((m) => typeof m === 'string') && messages.length > 0) {
      return { id: best.id, messages: messages as string[], similarity: best.similarity };
    }
  } catch {
    // Unreadable entry: drop it below
  }
  await prisma.answerCache.delete({ where: { id: best.id } }).catch(() => {});
  return null;
}

/** True when an answer is general enough to give to another customer. */
export function isShareableAnswer(messages: string[], customerName?: string | null): boolean {
  const text = messages.join('\n');
  if (!text.trim() || text.length > 2000) return false;
  // Phone, order or account numbers point to one specific customer
  if (/\d[\d\s-]{6,}\d/.test(text)) return false;
  const name = customerName?.trim();
  if (name && name.length >= 3) {
    const first = name.split(/\s+/)[0]!.toLowerCase();
    if (first.length >= 3 && text.toLowerCase().includes(first)) return false;
  }
  return true;
}

export async function saveCachedAnswer(
  prisma: PrismaClient,
  params: { tenantId: string; vector: number[]; language: string; embedModel: string; question: string; messages: string[] },
): Promise<void> {
  const count = await prisma.answerCache.count({ where: { tenantId: params.tenantId } });
  if (count >= MAX_ENTRIES) {
    const oldest = await prisma.answerCache.findMany({
      where: { tenantId: params.tenantId },
      orderBy: { lastUsedAt: 'asc' },
      select: { id: true },
      take: 100,
    });
    await prisma.answerCache.deleteMany({ where: { id: { in: oldest.map((o) => o.id) } } });
  }
  await prisma.answerCache.create({
    data: {
      tenantId: params.tenantId,
      language: params.language,
      embedModel: params.embedModel,
      question: params.question.slice(0, 1000),
      answer: JSON.stringify(params.messages),
      embedding: encodeEmbedding(params.vector),
    },
  });
}

/** Forget saved answers, e.g. after the business changes its knowledge or settings. */
export async function clearAnswerCache(prisma: PrismaClient, tenantId: string): Promise<number> {
  const res = await prisma.answerCache.deleteMany({ where: { tenantId } });
  return res.count;
}
