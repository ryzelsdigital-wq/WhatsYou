import { describe, expect, it, vi } from 'vitest';
import { processIncomingWhatsAppMessage, IncomingWorkerDeps } from '../src/processors/incoming-messages.processor';

function createBaseDeps(overrides?: {
  flows?: Array<Record<string, unknown>>;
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

  const flows = overrides?.flows ?? [];
  const flowRuns: Array<Record<string, unknown>> = [];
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
      findUnique: vi.fn(async () => ({ ownerAlertPhone: '+923001112233' })),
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
      findUnique: vi.fn(async () => ({ id: 'lead-1', name: 'Bilal', phoneNumber: '923009998877' })),
      update: vi.fn(async () => ({ id: 'lead-1', name: 'Bilal' })),
      create: vi.fn(async () => ({ id: 'lead-1', name: 'Bilal' })),
    },
    whatsAppSavedName: {
      findFirst: vi.fn(async () => null),
    },
    document: { findMany: vi.fn(async () => []) },
    flow: {
      findMany: vi.fn(async () => flows.filter((f) => f.enabled)),
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => flows.find((f) => f.id === where.id) ?? null),
      findFirst: vi.fn(async ({ where }: { where: { id: string } }) => flows.find((f) => f.id === where.id && !f.deletedAt) ?? null),
      update: vi.fn(async () => ({})),
    },
    flowNodeStat: { upsert: vi.fn(async () => ({})) },
    handoffLog: { create: vi.fn(async (args: { data: Record<string, unknown> }) => ({ id: 'hl-1', ...args.data })) },
    whatsAppSession: { findUnique: vi.fn(async () => ({ phoneNumber: '923000000000' })) },
    flowRun: {
      findFirst: vi.fn(async ({ where }: { where: { conversationId: string; status: { in: string[] } } }) =>
        [...flowRuns].reverse().find((r) => r.conversationId === where.conversationId && where.status.in.includes(r.status as string)) ?? null,
      ),
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => flowRuns.find((r) => r.id === where.id) ?? null),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const run = { id: `run-${flowRuns.length + 1}`, attempts: 0, cancelOnReply: true, currentNodeId: null, resumeAt: null, updatedAt: new Date(), ...data };
        flowRuns.push(run);
        return run;
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const run = flowRuns.find((r) => r.id === where.id)!;
        Object.assign(run, data, { updatedAt: new Date() });
        return run;
      }),
      updateMany: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        for (const r of flowRuns) if (r.status === 'AWAITING' || r.status === 'WAITING') Object.assign(r, data);
        return { count: 1 };
      }),
    },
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
    flowRuns,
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
      handoffLogId: 'hl-1',
    });
    // The reason is recorded for Assistant Debugging and included in the alert
    const log = (ctx.prismaMock as unknown as { handoffLog: { create: ReturnType<typeof vi.fn> } }).handoffLog.create.mock.calls[0]![0] as {
      data: Record<string, unknown>;
    };
    expect(log.data).toMatchObject({ kind: 'AI_HANDOFF', alertStatus: 'QUEUED' });
    expect(String(ctx.outgoingJobs[1]!.text)).toContain(String(log.data.reason));
  });

  it('a greeting with a low self-rated confidence does not hand the chat to the team', async () => {
    const ctx = createBaseDeps({
      ragResult: { messages: ['Hello! How can I help?'], handoff: false, handoffReason: '', confidence: 0, usedFallback: false },
    });
    const res = await processIncomingWhatsAppMessage(ctx.deps, { ...sampleInbound, text: 'Hi' });
    expect(res.status).toBe('AI_REPLIED');
    expect(ctx.getConvMode()).toBe('AI');
  });

  it('a real question with low confidence still goes to the team', async () => {
    const ctx = createBaseDeps({
      ragResult: { messages: ['Let me check.'], handoff: false, handoffReason: '', confidence: 0.1, usedFallback: false },
    });
    const res = await processIncomingWhatsAppMessage(ctx.deps, { ...sampleInbound, text: 'Do you ship to Dubai?' });
    expect(res.status).toBe('AI_REPLIED_WITH_HANDOFF');
  });

  it('voice notes go straight to the team: no transcription, no AI alert, no lead extraction', async () => {
    const ctx = createBaseDeps();
    const res = await processIncomingWhatsAppMessage(ctx.deps, {
      ...sampleInbound,
      messageType: 'AUDIO',
      text: '',
      mediaStorageKey: 'tenants/tenant-1/media/a.ogg',
      mimeType: 'audio/ogg',
    });
    expect(res.status).toBe('VOICE_HANDOFF');
    expect(ctx.getConvMode()).toBe('HUMAN');
    expect(ctx.deps.storage.downloadBuffer).not.toHaveBeenCalled();
    expect(ctx.ragService.generateGroundedReply).not.toHaveBeenCalled();
    expect(ctx.ragService.generateHandoffAlert).not.toHaveBeenCalled();
    expect(ctx.aiLogs).toHaveLength(0);
    expect(ctx.leadJobs).toHaveLength(0);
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

  describe('Automation flows', () => {
    const graph = {
      nodes: [
        { id: 's', type: 'start', position: { x: 0, y: 0 }, data: {} },
        {
          id: 'm',
          type: 'menu',
          position: { x: 0, y: 0 },
          data: { text: 'Welcome! Choose:', options: [{ id: 'a', label: 'Prices' }, { id: 'b', label: 'Book appointment' }, { id: 'c', label: 'Talk to team' }] },
        },
        { id: 'ai', type: 'ai', position: { x: 0, y: 0 }, data: {} },
        { id: 'q', type: 'question', position: { x: 0, y: 0 }, data: { text: 'Your name please?', saveTo: 'name' } },
        { id: 'thanks', type: 'message', position: { x: 0, y: 0 }, data: { text: 'Thanks! We will confirm your slot.' } },
        { id: 'w', type: 'wait', position: { x: 0, y: 0 }, data: { amount: 1, unit: 'days', cancelOnReply: true } },
        { id: 'h', type: 'handoff', position: { x: 0, y: 0 }, data: { text: 'Connecting you to our team.' } },
      ],
      edges: [
        { id: '1', source: 's', target: 'm' },
        { id: '2', source: 'm', target: 'ai', sourceHandle: 'a' },
        { id: '3', source: 'm', target: 'q', sourceHandle: 'b' },
        { id: '4', source: 'm', target: 'h', sourceHandle: 'c' },
        { id: '5', source: 'q', target: 'thanks' },
        { id: '6', source: 'thanks', target: 'w' },
      ],
    };
    const flow = (extra: Record<string, unknown> = {}) => ({
      id: 'flow-1', enabled: true, trigger: 'NEW_CUSTOMER', keywords: 'menu', graph, ...extra,
    });
    const msg = (text: string, n: number) => ({ ...sampleInbound, text, whatsappMessageId: `wamid-flow-${n}` });
    const texts = (ctx: ReturnType<typeof createBaseDeps>) => ctx.outgoingJobs.map((j) => String(j.text));

    it('greets a new customer with the menu instead of the AI', async () => {
      const ctx = createBaseDeps({ flows: [flow()] });
      const res = await processIncomingWhatsAppMessage(ctx.deps, msg('hi', 1));
      expect(res.status).toBe('FLOW_REPLIED');
      expect(ctx.ragService.generateGroundedReply).not.toHaveBeenCalled();
      expect(texts(ctx)[0]).toBe('Welcome! Choose:\n\n1️⃣ Prices\n2️⃣ Book appointment\n3️⃣ Talk to team');
    });

    it('menu number leads to a question, the answer is saved, and a follow-up timer is set', async () => {
      const ctx = createBaseDeps({ flows: [flow()], guardEnabled: true });
      // The topic check would call these off-topic; flows must answer first
      ctx.deps.guardClient = { chatComplete: vi.fn(async () => ({ text: '{"label":"OFF_TOPIC","lang":"en"}', tokensInput: 1, tokensOutput: 1, model: 'm' })) };
      const timers: unknown[] = [];
      ctx.deps.flowTimerQueue = { add: vi.fn(async (_n: string, d: unknown) => { timers.push(d); return {} as never; }) };

      await processIncomingWhatsAppMessage(ctx.deps, msg('hi', 1));
      const r2 = await processIncomingWhatsAppMessage(ctx.deps, msg('2', 2));
      expect(r2.status).toBe('FLOW_REPLIED');
      expect(texts(ctx).at(-1)).toBe('Your name please?');

      const r3 = await processIncomingWhatsAppMessage(ctx.deps, msg('Faisal', 3));
      expect(r3.status).toBe('FLOW_REPLIED');
      expect(ctx.prismaMock.lead.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ name: 'Faisal' }) }),
      );
      expect(texts(ctx).at(-1)).toBe('Thanks! We will confirm your slot.');
      expect(ctx.flowRuns[0]).toMatchObject({ status: 'WAITING', currentNodeId: 'w' });
      expect(timers).toHaveLength(1);
      expect(ctx.ragService.generateGroundedReply).not.toHaveBeenCalled();
    });

    it('an unclear reply gets an AI answer, then the menu again', async () => {
      const ctx = createBaseDeps({ flows: [flow()] });
      await processIncomingWhatsAppMessage(ctx.deps, msg('hi', 1));
      const res = await processIncomingWhatsAppMessage(ctx.deps, msg('what are your timings?', 2));
      expect(res.status).toBe('AI_REPLIED');
      expect(ctx.ragService.generateGroundedReply).toHaveBeenCalledTimes(1);
      expect(texts(ctx).at(-1)).toContain('Please reply with a number:');
    });

    it('choosing an option that goes to the AI lets the AI answer about that option', async () => {
      const ctx = createBaseDeps({ flows: [flow()] });
      await processIncomingWhatsAppMessage(ctx.deps, msg('hi', 1));
      const res = await processIncomingWhatsAppMessage(ctx.deps, msg('1', 2));
      expect(res.status).toBe('AI_REPLIED');
      const call = (ctx.ragService.generateGroundedReply as ReturnType<typeof vi.fn>).mock.calls[0]![0] as { query: string };
      expect(call.query).toBe('Prices');
    });

    it('team option hands the chat to a person', async () => {
      const ctx = createBaseDeps({ flows: [flow()] });
      await processIncomingWhatsAppMessage(ctx.deps, msg('hi', 1));
      const res = await processIncomingWhatsAppMessage(ctx.deps, msg('3', 2));
      expect(res.status).toBe('FLOW_HANDOFF');
      expect(ctx.getConvMode()).toBe('HUMAN');
      expect(texts(ctx)).toContain('Connecting you to our team.');
    });

    it('a keyword starts its flow for existing customers', async () => {
      const ctx = createBaseDeps({ flows: [flow({ trigger: 'KEYWORD' })] });
      (ctx.prismaMock.message as { count: ReturnType<typeof vi.fn> }).count.mockResolvedValue(5);
      const res = await processIncomingWhatsAppMessage(ctx.deps, msg('Menu', 1));
      expect(res.status).toBe('FLOW_REPLIED');
    });

    it('a general message like "hi" runs the default flow for existing customers', async () => {
      const general = [{ id: 't1', type: 'GENERAL', keywords: '', match: 'exact' }];
      const ctx = createBaseDeps({ flows: [flow({ trigger: null, keywords: null, triggers: general })] });
      (ctx.prismaMock.message as { count: ReturnType<typeof vi.fn> }).count.mockResolvedValue(5);
      const res = await processIncomingWhatsAppMessage(ctx.deps, msg('salam', 1));
      expect(res.status).toBe('FLOW_REPLIED');
      expect(ctx.ragService.generateGroundedReply).not.toHaveBeenCalled();
    });

    it('a specific question skips the default flow and the AI answers', async () => {
      const general = [{ id: 't1', type: 'GENERAL', keywords: '', match: 'exact' }];
      const ctx = createBaseDeps({ flows: [flow({ trigger: null, keywords: null, triggers: general })] });
      (ctx.prismaMock.message as { count: ReturnType<typeof vi.fn> }).count.mockResolvedValue(5);
      const res = await processIncomingWhatsAppMessage(ctx.deps, msg('weathershield 4 litre ka price?', 1));
      expect(res.status).toBe('AI_REPLIED');
      expect(ctx.ragService.generateGroundedReply).toHaveBeenCalledTimes(1);
    });

    it('a keyword wakes an automatically handed-off chat and starts the flow', async () => {
      const ctx = createBaseDeps({ flows: [flow({ trigger: 'KEYWORD' })], conversationMode: 'HUMAN' });
      (ctx.prismaMock.message as { count: ReturnType<typeof vi.fn> }).count.mockResolvedValue(0);
      const res = await processIncomingWhatsAppMessage(ctx.deps, msg('Menu', 1));
      expect(res.status).toBe('FLOW_REPLIED');
      expect(ctx.getConvMode()).toBe('AI');
    });

    it('a keyword does not interrupt a team member who replied recently', async () => {
      const ctx = createBaseDeps({ flows: [flow({ trigger: 'KEYWORD' })], conversationMode: 'HUMAN' });
      (ctx.prismaMock.message as { count: ReturnType<typeof vi.fn> }).count.mockResolvedValue(2);
      const res = await processIncomingWhatsAppMessage(ctx.deps, msg('Menu', 1));
      expect(res.status).toBe('HUMAN_MODE_SKIPPED');
      expect(ctx.getConvMode()).toBe('HUMAN');
    });

    it('flow replies do not run the AI lead extraction', async () => {
      const ctx = createBaseDeps({ flows: [flow()] });
      await processIncomingWhatsAppMessage(ctx.deps, msg('hi', 1));
      await processIncomingWhatsAppMessage(ctx.deps, msg('2', 2));
      expect(ctx.leadJobs).toHaveLength(0);
    });

    it('a form collects details and a webhook sends them; failure goes to the team', async () => {
      const formFlow = {
        nodes: [
          { id: 's', type: 'start', position: { x: 0, y: 0 }, data: {} },
          {
            id: 'f',
            type: 'form',
            position: { x: 0, y: 0 },
            data: {
              fields: [
                { id: 'a', label: 'Email?', key: 'email', type: 'email', required: true },
                { id: 'b', label: 'Budget?', key: 'budget', type: 'number', required: true, saveTo: 'budget' },
              ],
              doneText: 'Thanks!',
            },
          },
          { id: 'w', type: 'webhook', position: { x: 0, y: 0 }, data: { method: 'POST', url: 'https://93.184.216.34/hook', headers: [], body: [], includeAll: true } },
          { id: 'ok', type: 'message', position: { x: 0, y: 0 }, data: { text: 'You are booked.' } },
          { id: 'h', type: 'handoff', position: { x: 0, y: 0 }, data: { text: 'Our team will confirm.' } },
        ],
        edges: [
          { id: '1', source: 's', target: 'f' },
          { id: '2', source: 'f', target: 'w' },
          { id: '3', source: 'w', target: 'ok', sourceHandle: 'success' },
          { id: '4', source: 'w', target: 'h', sourceHandle: 'failed' },
        ],
      };
      for (const status of [200, 500]) {
        const ctx = createBaseDeps({ flows: [flow({ graph: formFlow })] });
        const fetchSpy = vi.fn(async () => new Response('', { status }));
        ctx.deps.flowHttpFetch = fetchSpy as never;
        await processIncomingWhatsAppMessage(ctx.deps, msg('hi', 1));
        expect(texts(ctx).at(-1)).toBe('Email?');
        await processIncomingWhatsAppMessage(ctx.deps, msg('ali@shop.pk', 2));
        const last = await processIncomingWhatsAppMessage(ctx.deps, msg('25,000', 3));
        const body = JSON.parse(String((fetchSpy.mock.calls[0] as unknown as [string, RequestInit])[1].body));
        expect(body).toMatchObject({ email: 'ali@shop.pk', budget: '25000', phone: '923009998877', name: 'Bilal' });
        if (status === 200) {
          expect(last.status).toBe('FLOW_REPLIED');
          expect(texts(ctx).slice(-2)).toEqual(['Thanks!', 'You are booked.']);
        } else {
          expect(last.status).toBe('FLOW_HANDOFF');
          expect(ctx.getConvMode()).toBe('HUMAN');
        }
        expect(ctx.ragService.generateGroundedReply).not.toHaveBeenCalled();
      }
    });

    it('multiple triggers with match modes, actions, and jumping into another flow', async () => {
      const main = {
        nodes: [
          { id: 's', type: 'start', position: { x: 0, y: 0 }, data: {} },
          {
            id: 'act',
            type: 'actions',
            position: { x: 0, y: 0 },
            data: { actions: [{ type: 'addTag', tag: 'Price Inquiry' }, { type: 'setStage', stage: 'INTERESTED' }, { type: 'notifyTeam', text: 'New price request' }] },
          },
          { id: 'go', type: 'startFlow', position: { x: 0, y: 0 }, data: { flowId: 'sub' } },
        ],
        edges: [
          { id: '1', source: 's', target: 'act' },
          { id: '2', source: 'act', target: 'go' },
        ],
      };
      const sub = {
        nodes: [
          { id: 's', type: 'start', position: { x: 0, y: 0 }, data: {} },
          { id: 'm', type: 'message', position: { x: 0, y: 0 }, data: { text: 'Here are our prices.' } },
        ],
        edges: [{ id: '1', source: 's', target: 'm' }],
      };
      const ctx = createBaseDeps({
        flows: [
          {
            id: 'main',
            enabled: true,
            trigger: 'KEYWORD',
            keywords: null,
            graph: main,
            triggers: [
              { id: 't1', type: 'KEYWORD', keywords: 'price', match: 'starts' },
              { id: 't2', type: 'KEYWORD', keywords: 'rate', match: 'contains' },
            ],
          },
          // Sub-flows can be off for triggers and still be started by another flow
          { id: 'sub', enabled: false, trigger: 'KEYWORD', keywords: null, graph: sub, triggers: [] },
        ],
      });
      (ctx.prismaMock.message as { count: ReturnType<typeof vi.fn> }).count.mockResolvedValue(5);

      const res = await processIncomingWhatsAppMessage(ctx.deps, msg('price kya hai?', 1));
      expect(res.status).toBe('FLOW_REPLIED');
      expect(texts(ctx)).toContain('Here are our prices.');
      expect(ctx.prismaMock.lead.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'INTERESTED' }) }));
      expect(ctx.notifications.length + (ctx.prismaMock.notification as { create: ReturnType<typeof vi.fn> }).create.mock.calls.length).toBeGreaterThan(0);
      expect(ctx.outgoingJobs.some((j) => j.isOwnerSystemAlert === true && String(j.text).includes('New price request'))).toBe(true);
      expect((ctx.prismaMock.flowNodeStat as { upsert: ReturnType<typeof vi.fn> }).upsert).toHaveBeenCalled();
      expect(ctx.flowRuns.map((r) => r.flowId)).toEqual(['main', 'sub']);

      const other = await processIncomingWhatsAppMessage(ctx.deps, msg('what price?', 2));
      expect(other.status).toBe('AI_REPLIED');
    });

    it('flows in Trash never start', async () => {
      const ctx = createBaseDeps({ flows: [flow({ deletedAt: new Date() })] });
      ctx.prismaMock.flow.findMany = vi.fn(async ({ where }: { where: { deletedAt?: null } }) =>
        [flow({ deletedAt: new Date() })].filter((f) => !(where.deletedAt === null && f.deletedAt)),
      );
      const res = await processIncomingWhatsAppMessage(ctx.deps, msg('hi', 1));
      expect(res.status).toBe('AI_REPLIED');
    });

    it('disabled flows do nothing', async () => {
      const ctx = createBaseDeps({ flows: [flow({ enabled: false })] });
      const res = await processIncomingWhatsAppMessage(ctx.deps, msg('hi', 1));
      expect(res.status).toBe('AI_REPLIED');
    });
  });
});
