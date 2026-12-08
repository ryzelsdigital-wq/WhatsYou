import { describe, expect, it } from 'vitest';
import { decodeEmbedding } from '@replymate/database';
import { clearAnswerCache, cosine, findCachedAnswer, isShareableAnswer, saveCachedAnswer } from '../src/rag/answer-cache';

/** Minimal in-memory stand-in for the AnswerCache table. */
function fakePrisma() {
  const rows: Array<Record<string, any>> = [];
  const match = (r: Record<string, any>, where: Record<string, any>) =>
    Object.entries(where).every(([k, v]) => {
      if (k === 'createdAt') return r.createdAt >= v.gte;
      if (k === 'id' && v && typeof v === 'object') return v.in.includes(r.id);
      return r[k] === v;
    });
  const answerCache = {
    findMany: async ({ where, take }: any) => rows.filter((r) => match(r, where)).slice(0, take ?? 1000),
    update: async ({ where, data }: any) => {
      const r = rows.find((x) => x.id === where.id)!;
      r.hits += data.hits.increment;
      r.lastUsedAt = data.lastUsedAt;
      return r;
    },
    delete: async ({ where }: any) => rows.splice(rows.findIndex((x) => x.id === where.id), 1),
    count: async ({ where }: any) => rows.filter((r) => match(r, where)).length,
    deleteMany: async ({ where }: any) => {
      const before = rows.length;
      for (let i = rows.length - 1; i >= 0; i--) if (match(rows[i]!, where)) rows.splice(i, 1);
      return { count: before - rows.length };
    },
    create: async ({ data }: any) => {
      const r = { id: `a${rows.length + 1}`, hits: 0, createdAt: new Date(), lastUsedAt: new Date(), ...data };
      rows.push(r);
      return r;
    },
  };
  return { prisma: { answerCache } as any, rows };
}

const v = (...xs: number[]) => xs;

describe('Answer memory', () => {
  it('reuses an answer for a very similar question in the same language only', async () => {
    const { prisma, rows } = fakePrisma();
    await saveCachedAnswer(prisma, {
      tenantId: 't1',
      vector: v(1, 0, 0.1),
      language: 'roman_ur',
      embedModel: 'e',
      question: 'Weather-shield 4L price',
      messages: ['Weather-shield 4L ki price Rs 6,200 hai.'],
    });
    expect(decodeEmbedding(rows[0]!.embedding).length).toBe(3);

    const hit = await findCachedAnswer(prisma, { tenantId: 't1', vector: v(1, 0.02, 0.1), language: 'roman_ur', embedModel: 'e' });
    expect(hit?.messages).toEqual(['Weather-shield 4L ki price Rs 6,200 hai.']);
    expect(rows[0]!.hits).toBe(1);

    expect(await findCachedAnswer(prisma, { tenantId: 't1', vector: v(1, 0.02, 0.1), language: 'en', embedModel: 'e' })).toBeNull();
    expect(await findCachedAnswer(prisma, { tenantId: 't2', vector: v(1, 0.02, 0.1), language: 'roman_ur', embedModel: 'e' })).toBeNull();
    expect(await findCachedAnswer(prisma, { tenantId: 't1', vector: v(0, 1, 0), language: 'roman_ur', embedModel: 'e' })).toBeNull();
  });

  it('forgets everything for a business on clear', async () => {
    const { prisma } = fakePrisma();
    await saveCachedAnswer(prisma, { tenantId: 't1', vector: v(1, 0), language: 'en', embedModel: 'e', question: 'q', messages: ['a'] });
    expect(await clearAnswerCache(prisma, 't1')).toBe(1);
    expect(await findCachedAnswer(prisma, { tenantId: 't1', vector: v(1, 0), language: 'en', embedModel: 'e' })).toBeNull();
  });

  it('never saves personal answers', () => {
    expect(isShareableAnswer(['Our shop opens at 10am.'])).toBe(true);
    expect(isShareableAnswer(['Rs 6,200 for 4 litres.'])).toBe(true);
    expect(isShareableAnswer(['Faisal, your order is on the way.'], 'Faisal Khan')).toBe(false);
    expect(isShareableAnswer(['Call us on 0300 1234567.'])).toBe(false);
    expect(isShareableAnswer(['Your order #12345678 shipped.'])).toBe(false);
  });

  it('cosine similarity', () => {
    expect(cosine([1, 0], [2, 0])).toBeCloseTo(1);
    expect(cosine([1, 0], [0, 1])).toBeCloseTo(0);
  });
});
