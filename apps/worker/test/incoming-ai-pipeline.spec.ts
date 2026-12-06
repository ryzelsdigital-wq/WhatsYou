import { describe, expect, it, vi } from 'vitest';
import { processIncomingWhatsAppMessage, IncomingWorkerDeps } from '../src/processors/incoming-messages.processor';

function createBaseDeps(overrides?: {
  guardEnabled?: boolean;
  conversationMode?: 'AI' | 'HUMAN';
  awayWindowKey?: string | null;
  businessHoursEnabled?: boolean;
  aiRepliesUsed?: number;
  monthlyReplies?: number;
  ragResult?: {
    messages: string[];
    handoff: boolean;
    handoffReason: string;
    confidence: number;
    usedFallback: boolean;
  };
}) {
  const outgoingJobs: Array<Record<string, unknown>> = [];
  const leadJobs: Array<Record<string, unknown>> = [];
  const emailJobs: Array<Record<string, unknown>> = [];
  const aiLogs: Array<Record<string, unknown>> = [];
  const notifications: Array<Record<string, unknown>> = [];

  let convMode = overrides?.conversationMode ?? 'AI';
  let awayWindowKey = overrides?.awayWindowKey ?? null;
  let aiRepliesUsed = overrides?.aiRepliesUsed ?? 0;
  let limitNotifiedAt: Date | null = null;
  let msgSeq = 0;

  const prismaMock: Record<string, unknown> = {
    message: {
      findUnique: vi.fn(async () => null),
      findMany: vi.fn(async () => []),
      count: vi.fn(async () => 1),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
        id: `msg_${++msgSeq}`,
        ...data,
      })),
    },
    tenant: {
      findUniqueOrThrow: vi.fn(async () => ({
        id: 'tenant-1',
        businessName: 'Crescent Clinic',
        timezone: 'UTC',
        overrideMonthlyReplies: null,
        plan: { monthlyReplies: overrides?.monthlyReplies ?? 100 },
      })),
    },
    tenantAiSettings: {
      upsert: vi.fn(async () => ({
        tenantId: 'tenant-1',
        provider: 'OPENAI',
        chatModel: 'gpt-4o-mini',
        promptVersion: 'v1',
        useOwnApiKey: false,
        encryptedApiKey: null,
        apiKeyIv: null,
        apiKeyAuthTag: null,
        autoReplyEnabled: true,
        // Topic protection is covered by guard-pipeline.spec.ts
        guardEnabled: overrides?.guardEnabled ?? false,
        businessHoursEnabled: overrides?.businessHoursEnabled ?? false,
        timezone: 'UTC',
        businessHoursJson: {
          mon: { enabled: false, open: '09:00', close: '18:00' },
          tue: { enabled: false, open: '09:00', close: '18:00' },
          wed: { enabled: false, open: '09:00', close: '18:00' },
          thu: { enabled: false, open: '09:00', close: '18:00' },
          fri: { enabled: false, open: '09:00', close: '18:00' },
          sat: { enabled: false, open: '09:00', close: '18:00' },
          sun: { enabled: false, open: '09:00', close: '18:00' },
        },
        awayMessage: 'We are currently closed and will reply soon.',
        fallbackMessage: 'I will confirm with our team shortly.',
        minConfidenceThreshold: 0.55,
        ownerAlertPhone: '+923001112233',
      })),
    },
    lead: {
      findUnique: vi.fn(async () => ({ id: 'lead-1', name: 'Bilal' })),
      update: vi.fn(async () => ({ id: 'lead-1', name: 'Bilal' })),
      create: vi.fn(async () => ({ id: 'lead-1', name: 'Bilal' })),
    },
    whatsAppSavedName: {
      findFirst: vi.fn(async () => null),
    },
    document: { findMany: vi.fn(async () => []) },
    guardEvent: { create: vi.fn(async () => ({ id: 'g-1' })) },
    platformSetting: { findUnique: vi.fn(async () => null) },
    conversation: {
      findUnique: vi.fn(async () => null),
      upsert: vi.fn(async () => ({
        id: 'conv-1',
        tenantId: 'tenant-1',
        leadId: 'lead-1',
        mode: convMode,
        awayWindowKey,
      })),
      update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        if (data.mode) convMode = data.mode as 'AI' | 'HUMAN';
        if (data.awayWindowKey) awayWindowKey = data.awayWindowKey as string;
        return { id: 'conv-1', mode: convMode, awayWindowKey };
      }),
    },
    tenantUsage: {
      upsert: vi.fn(async () => ({
        id: 'u-1',
        aiRepliesUsed,
        limitReachedNotifiedAt: limitNotifiedAt,
      })),
      updateMany: vi.fn(async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        if ('aiRepliesUsed' in where) {
          const lt = (where.aiRepliesUsed as { lt: number }).lt;
          if (aiRepliesUsed < lt) {
            aiRepliesUsed += 1;
            return { count: 1 };
          }
          return { count: 0 };
        }
        if ('limitReachedNotifiedAt' in where && limitNotifiedAt === null) {
          limitNotifiedAt = data.limitReachedNotifiedAt as Date;
          return { count: 1 };
        }
        return { count: 0 };
      }),
      findUniqueOrThrow: vi.fn(async () => ({
        id: 'u-1',
        aiRepliesUsed,
        limitReachedNotifiedAt: limitNotifiedAt,
      })),
    },
    user: {
      findFirst: vi.fn(async () => ({
        id: 'owner-1',
        email: 'owner@clinic.test',
        name: 'Dr. Ali',
      })),
    },
    notification: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        notifications.push(data);
        return { id: 'notif-1' };
      }),
    },
    aiUsageLog: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        aiLogs.push(data);
        return { id: 'log-1' };
      }),
      createMany: vi.fn(async ({ data }: { data: Array<Record<string, unknown>> }) => {
        aiLogs.push(...data);
        return { count: data.length };
      }),
    },
  };
  prismaMock.$transaction = vi.fn(async (cb: (tx: typeof prismaMock) => Promise<unknown>) => cb(prismaMock));

  const ragService = {
    generateGroundedReply: vi.fn(async () => ({
      rewrittenQuery: 'scaling price',
      messages: overrides?.ragResult?.messages ?? ['Scaling costs *Rs 3,500*.', 'Would you like to book an appointment?'],
      handoff: overrides?.ragResult?.handoff ?? false,
      handoffReason: overrides?.ragResult?.handoffReason ?? '',
      confidence: overrides?.ragResult?.confidence ?? 0.92,
      usedFallback: overrides?.ragResult?.usedFallback ?? false,
      topSimilarityScore: 0.89,
      sources: [
        {
          chunkId: 'chk-1',
          documentId: 'doc-1',
          sourceName: 'Clinic Fees',
          page: 1,
          url: null,
          heading: 'Dental',
          excerpt: 'Scaling Rs 3,500',
          vectorScore: 0.89,
          textScore: 0.2,
          combinedScore: 0.72,
        },
      ],
      tokensInput: 250,
      tokensOutput: 60,
      estimatedCostMicros: 74,
      modelUsed: 'gpt-4o-mini',
      providerUsed: 'OPENAI' as const,
      usedOwnKey: false,
      usageRecords: [
        {
          operation: 'REPLY' as const,
          provider: 'OPENAI' as const,
          model: 'gpt-4o-mini',
          tokensInput: 250,
          tokensOutput: 60,
          costMicros: 74,
          usedOwnKey: false,
        },
      ],
    })),
    generateHandoffAlert: vi.fn(async () => ({
      alertText: 'ALERT: Bilal (923009998877) needs human reply for custom refund request.',
      usageRecord: null,
    })),
  };

  const deps: IncomingWorkerDeps = {
    prisma: prismaMock as never,
    redis: { publish: vi.fn(async () => 1) },
    emailQueue: {
      add: vi.fn(async (_n, d) => {
        emailJobs.push(d as unknown as Record<string, unknown>);
        return {} as never;
      }),
    },
    outgoingQueue: {
      add: vi.fn(async (_n, d) => {
        outgoingJobs.push(d as unknown as Record<string, unknown>);
        return {} as never;
      }),
    },
    leadExtractionQueue: {
      add: vi.fn(async (_n, d) => {
        leadJobs.push(d as unknown as Record<string, unknown>);
        return {} as never;
      }),
    },
    storage: { downloadBuffer: vi.fn(async () => Buffer.from('audio')) },
    ragService,
    platformKeys: { openaiApiKey: 'test-key', masterKeyHex: '0'.repeat(64) },
    appUrl: 'http://localhost:3000',
  };

  return {
    deps,
    outgoingJobs,
    leadJobs,
    emailJobs,
    aiLogs,
    notifications,
    ragService,
    prismaMock,
    getConvMode: () => convMode,
  };
}

const sampleInbound = {
  tenantId: 'tenant-1',
  whatsappMessageId: 'wamid-100',
  remoteJid: '923009998877@s.whatsapp.net',
  phoneNumber: '923009998877',
  pushName: 'Bilal',
  messageType: 'TEXT' as const,
  text: 'Scaling kitne ki hai?',
  mediaStorageKey: null,
  mimeType: null,
  timestamp: new Date().toISOString(),
};

describe('Phase 4 Incoming AI Reply Pipeline', () => {
  it('skips AI replies when conversation is in HUMAN takeover mode', async () => {
    const ctx = createBaseDeps({ conversationMode: 'HUMAN' });
    const res = await processIncomingWhatsAppMessage(ctx.deps, sampleInbound);
    expect(res.status).toBe('HUMAN_MODE_SKIPPED');
    expect(ctx.ragService.generateGroundedReply).not.toHaveBeenCalled();
    expect(ctx.outgoingJobs).toHaveLength(0);
    expect(ctx.leadJobs).toHaveLength(1);
  });

  it('sends closed-hours away message only once per closed window', async () => {
    const ctx = createBaseDeps({ businessHoursEnabled: true });
    const first = await processIncomingWhatsAppMessage(ctx.deps, sampleInbound);
    expect(first.status).toBe('AWAY_MESSAGE_SENT');
    expect(ctx.outgoingJobs).toHaveLength(1);

    const second = await processIncomingWhatsAppMessage(ctx.deps, {
      ...sampleInbound,
      whatsappMessageId: 'wamid-101',
    });
    expect(second.status).toBe('AWAY_ALREADY_SENT');
    expect(ctx.outgoingJobs).toHaveLength(1);
  });

  it('blocks LLM reply and notifies owner once when monthly reply quota is reached', async () => {
    const ctx = createBaseDeps({ aiRepliesUsed: 10, monthlyReplies: 10 });
    const res = await processIncomingWhatsAppMessage(ctx.deps, sampleInbound);
    expect(res.status).toBe('QUOTA_EXCEEDED');
    expect(ctx.ragService.generateGroundedReply).not.toHaveBeenCalled();
    expect(ctx.emailJobs).toHaveLength(1);
    expect(ctx.notifications).toHaveLength(1);
  });

  it('queues multi-bubble RAG replies, logs usage, and hands off + alerts owner on handoff=true', async () => {
    const ctx = createBaseDeps({
      ragResult: {
        messages: ['I will confirm this refund with our team shortly.'],
        handoff: true,
        handoffReason: 'Customer requested a refund',
        confidence: 0.4,
        usedFallback: false,
      },
    });

    const res = await processIncomingWhatsAppMessage(ctx.deps, sampleInbound);
    expect(res.status).toBe('AI_REPLIED_WITH_HANDOFF');
    expect(ctx.getConvMode()).toBe('HUMAN');
    expect(ctx.aiLogs).toHaveLength(1);
    expect(ctx.notifications).toHaveLength(1);
    // 1 customer bubble + 1 owner system alert
    expect(ctx.outgoingJobs).toHaveLength(2);
    expect(ctx.outgoingJobs[1]).toMatchObject({
      remoteJid: '923001112233@s.whatsapp.net',
      isOwnerSystemAlert: true,
    });
  });

  describe('Topic protection', () => {
    const fakeGuard = (label: string) => ({
      chatComplete: vi.fn(async () => ({
        text: JSON.stringify({ label, lang: 'en' }),
        tokensInput: 150,
        tokensOutput: 8,
        model: 'gpt-4o-mini',
      })),
    });

    it('declines an off-topic question with the polite reply: no main AI call, no quota, no text stored', async () => {
      const ctx = createBaseDeps({ guardEnabled: true });
      ctx.deps.guardClient = fakeGuard('OFF_TOPIC');
      const res = await processIncomingWhatsAppMessage(ctx.deps, { ...sampleInbound, text: 'Who won the cricket world cup?' });

      expect(res.status).toBe('GUARD_BLOCKED');
      expect(ctx.ragService.generateGroundedReply).not.toHaveBeenCalled();
      const tu = ctx.prismaMock.tenantUsage as { updateMany: ReturnType<typeof vi.fn> };
      expect(tu.updateMany).not.toHaveBeenCalled();
      expect(ctx.outgoingJobs).toHaveLength(1);
      expect(String(ctx.outgoingJobs[0]!.text)).toContain('Crescent Clinic');

      const ge = ctx.prismaMock.guardEvent as { create: ReturnType<typeof vi.fn> };
      const event = ge.create.mock.calls[0]![0].data as Record<string, unknown>;
      expect(event).toMatchObject({ tenantId: 'tenant-1', kind: 'OFF_TOPIC', source: 'classifier' });
      expect(JSON.stringify(event)).not.toContain('cricket');
      expect(ctx.aiLogs.some((l) => l.operation === 'GUARD')).toBe(true);
    });

    it('blocks code requests without calling any AI', async () => {
      const ctx = createBaseDeps({ guardEnabled: true });
      const guard = fakeGuard('ON_TOPIC');
      ctx.deps.guardClient = guard;
      const res = await processIncomingWhatsAppMessage(ctx.deps, { ...sampleInbound, text: 'mujhe ek HTML page bana do' });
      expect(res.status).toBe('GUARD_BLOCKED');
      expect(guard.chatComplete).not.toHaveBeenCalled();
      expect(ctx.ragService.generateGroundedReply).not.toHaveBeenCalled();
    });

    it('lets business questions through to the normal reply', async () => {
      const ctx = createBaseDeps({ guardEnabled: true });
      ctx.deps.guardClient = fakeGuard('ON_TOPIC');
      const res = await processIncomingWhatsAppMessage(ctx.deps, { ...sampleInbound, text: 'aap ka rate kya hai?' });
      expect(res.status).not.toBe('GUARD_BLOCKED');
      expect(ctx.ragService.generateGroundedReply).toHaveBeenCalledTimes(1);
    });

    it('plays safe when the check fails', async () => {
      const ctx = createBaseDeps({ guardEnabled: true });
      ctx.deps.guardClient = { chatComplete: vi.fn(async () => { throw new Error('timeout'); }) };
      const res = await processIncomingWhatsAppMessage(ctx.deps, { ...sampleInbound, text: 'what are your prices?' });
      expect(res.status).toBe('GUARD_BLOCKED');
      expect(ctx.ragService.generateGroundedReply).not.toHaveBeenCalled();
    });

    it('stops replying to a customer flooding messages', async () => {
      const ctx = createBaseDeps({ guardEnabled: true });
      (ctx.prismaMock.message as { count: ReturnType<typeof vi.fn> }).count.mockResolvedValue(31);
      const res = await processIncomingWhatsAppMessage(ctx.deps, sampleInbound);
      expect(res.status).toBe('GUARD_RATE_LIMITED');
      expect(ctx.outgoingJobs).toHaveLength(0);
    });
  });
});
