import type { PrismaClient, Queue } from '@replymate/database';
import {
  buildWebhookRequest,
  callWebhook,
  continueAfterWebhook,
  continueFlow,
  createRedactedLogger,
  matchesKeyword,
  startFlow,
  type FlowContext,
  type FlowStepResult,
} from '@replymate/core';
import {
  flowGraphSchema,
  type FlowGraph,
  type FlowLeadField,
  type OutgoingMessageJobPayload,
} from '@replymate/shared';

const logger = createRedactedLogger('worker-flows');

/** A customer parked on a menu or question this long is treated as having left the flow. */
const AWAITING_EXPIRY_MS = 24 * 60 * 60 * 1000;
/** Unclear replies to one menu before the flow steps aside for the AI. */
const MAX_UNMATCHED = 3;
const ACTIVE = ['AWAITING', 'WAITING'];

export interface FlowTimerJobPayload {
  tenantId: string;
  runId: string;
  /** ISO time the timer was set for; stale jobs from older timers are ignored. */
  resumeAt: string;
}

export interface FlowDeps {
  prisma: PrismaClient;
  outgoingQueue: Pick<Queue<OutgoingMessageJobPayload>, 'add'>;
  flowTimerQueue?: Pick<Queue<FlowTimerJobPayload>, 'add'>;
  notifyInbox?: (conversationId: string) => Promise<void>;
  /** HTTP client for webhook steps (tests); defaults to the global fetch. */
  httpFetch?: typeof fetch;
}

const MAX_WEBHOOKS_PER_TURN = 5;

export interface FlowTarget {
  tenantId: string;
  conversationId: string;
  leadId: string;
  remoteJid: string;
}

export interface InboundFlowOutcome {
  /** The flow replied; the AI must not answer this message. */
  handled: boolean;
  /** Text to send after the AI reply, re-showing the open menu. */
  reprompt?: string;
  /** The flow asked to pass the chat to a person. */
  handoff?: { text?: string };
  /** Message the AI should answer instead of the raw reply (e.g. the chosen menu option). */
  aiText?: string;
}

type FlowRow = { id: string; graph: unknown; trigger: string; keywords: string | null; enabled: boolean };

function parseGraph(raw: unknown): FlowGraph | null {
  const parsed = flowGraphSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

function parseVars(raw: string | null): Record<string, string> {
  if (!raw) return {};
  try {
    const v = JSON.parse(raw) as unknown;
    return v && typeof v === 'object' ? (v as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function asTags(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.filter((t): t is string => typeof t === 'string') : [];
}

async function loadContext(prisma: PrismaClient, leadId: string, varsRaw: string | null): Promise<FlowContext> {
  const lead = await prisma.lead.findUnique({
    where: { id: leadId },
    select: {
      name: true,
      city: true,
      interest: true,
      budget: true,
      quantity: true,
      preferredTime: true,
      notes: true,
      tags: true,
      phoneNumber: true,
    },
  });
  return {
    lead: {
      name: lead?.name ?? null,
      city: lead?.city ?? null,
      interest: lead?.interest ?? null,
      budget: lead?.budget ?? null,
      quantity: lead?.quantity ?? null,
      preferredTime: lead?.preferredTime ?? null,
      notes: lead?.notes ?? null,
    },
    tags: asTags(lead?.tags),
    vars: parseVars(varsRaw),
    phone: lead?.phoneNumber ?? undefined,
  };
}

function messageTypeFor(mime?: string | null): 'TEXT' | 'IMAGE' | 'VIDEO' | 'DOCUMENT' {
  if (!mime) return 'TEXT';
  if (mime.startsWith('image/')) return 'IMAGE';
  if (mime.startsWith('video/')) return 'VIDEO';
  return 'DOCUMENT';
}

/**
 * Performs a step result: sends messages, saves answers and tags, stores the run position
 * and schedules wait timers. Handoff is returned for the caller to perform.
 */
export async function applyFlowResult(
  deps: FlowDeps,
  target: FlowTarget,
  run: { id: string; flowId: string },
  result: FlowStepResult,
): Promise<{ handoff?: { text?: string }; sent: number }> {
  const { prisma } = deps;
  let sent = 0;
  let handoff: { text?: string } | undefined;

  for (const action of result.actions) {
    if (action.type === 'send') {
      const media = action.media ?? undefined;
      const content = action.text || media?.fileName || '';
      if (!content) continue;
      const msg = await prisma.message.create({
        data: {
          tenantId: target.tenantId,
          conversationId: target.conversationId,
          direction: 'OUTBOUND',
          senderType: 'AI',
          messageType: messageTypeFor(media?.mimeType),
          content,
          mediaStorageKey: media?.storageKey ?? null,
          status: 'QUEUED',
          aiModelUsed: 'flow',
        },
      });
      await deps.outgoingQueue.add('wa-outbound', {
        tenantId: target.tenantId,
        remoteJid: target.remoteJid,
        text: action.text,
        ...(media ? { media } : {}),
        isOwnerSystemAlert: false,
        correlationId: `flow_${run.id}_${msg.id}`,
        messageId: msg.id,
        conversationId: target.conversationId,
      });
      sent++;
    } else if (action.type === 'saveLead') {
      const field: FlowLeadField = action.field;
      if (field === 'notes') {
        const lead = await prisma.lead.findUnique({ where: { id: target.leadId }, select: { notes: true } });
        const notes = [lead?.notes, action.value].filter(Boolean).join('\n').slice(-4000);
        await prisma.lead.update({ where: { id: target.leadId }, data: { notes, sheetSyncPending: true } });
      } else {
        await prisma.lead.update({ where: { id: target.leadId }, data: { [field]: action.value, sheetSyncPending: true } });
      }
    } else if (action.type === 'tag') {
      const lead = await prisma.lead.findUnique({ where: { id: target.leadId }, select: { tags: true } });
      const tags = asTags(lead?.tags);
      if (!tags.includes(action.tag)) {
        await prisma.lead.update({ where: { id: target.leadId }, data: { tags: [...tags, action.tag].slice(0, 30) } });
      }
    } else if (action.type === 'handoff') {
      handoff = { text: action.text };
    }
  }

  if (sent > 0) {
    const last = [...result.actions].reverse().find((a) => a.type === 'send');
    if (last && last.type === 'send') {
      await prisma.conversation
        .update({
          where: { id: target.conversationId },
          data: { lastMessageAt: new Date(), lastMessagePreview: (last.text || last.media?.fileName || '').slice(0, 140) },
        })
        .catch(() => {});
    }
  }

  await prisma.flowRun.update({
    where: { id: run.id },
    data: {
      status: result.status,
      currentNodeId: result.currentNodeId,
      vars: JSON.stringify(result.vars),
      attempts: 0,
      resumeAt: result.resumeAt ?? null,
      cancelOnReply: result.cancelOnReply ?? true,
    },
  });

  if (result.status === 'WAITING' && result.resumeAt && deps.flowTimerQueue) {
    await deps.flowTimerQueue.add(
      'flow-resume',
      { tenantId: target.tenantId, runId: run.id, resumeAt: result.resumeAt.toISOString() },
      {
        jobId: `flow_${run.id}_${result.resumeAt.getTime()}`,
        delay: Math.max(0, result.resumeAt.getTime() - Date.now()),
        removeOnComplete: 200,
        removeOnFail: 200,
      },
    );
  }

  if (sent > 0 && deps.notifyInbox) await deps.notifyInbox(target.conversationId).catch(() => {});
  return { handoff, sent };
}

/**
 * Applies a step result, then runs any webhook steps it reached and continues the flow
 * down their "success" or "failed" exit.
 */
async function settle(
  deps: FlowDeps,
  target: FlowTarget,
  run: { id: string; flowId: string },
  graph: FlowGraph,
  ctx: FlowContext,
  first: FlowStepResult,
): Promise<{ handoff?: { text?: string }; sent: number; handToAi: boolean }> {
  let result = first;
  let sent = 0;
  let handoff: { text?: string } | undefined;
  for (let i = 0; ; i++) {
    const applied = await applyFlowResult(deps, target, run, result);
    sent += applied.sent;
    handoff = applied.handoff ?? handoff;
    if (!result.pendingWebhook || i >= MAX_WEBHOOKS_PER_TURN) break;

    const node = graph.nodes.find((n) => n.id === result.pendingWebhook!.nodeId);
    if (!node || node.type !== 'webhook') break;
    const outcome = await callWebhook(buildWebhookRequest(node.data, ctx), deps.httpFetch);
    logger.info(
      { tenantId: target.tenantId, runId: run.id, ok: outcome.ok, status: outcome.status },
      'Flow webhook called',
    );
    result = continueAfterWebhook(graph, node.id, outcome.ok, ctx);
  }
  return { handoff, sent, handToAi: !!result.handToAi };
}

async function begin(deps: FlowDeps, target: FlowTarget, flow: FlowRow, graph: FlowGraph): Promise<InboundFlowOutcome> {
  const { prisma } = deps;
  const run = await prisma.flowRun.create({
    data: {
      tenantId: target.tenantId,
      flowId: flow.id,
      conversationId: target.conversationId,
      remoteJid: target.remoteJid,
      status: 'AWAITING',
      vars: '{}',
    },
  });
  await prisma.flow.update({ where: { id: flow.id }, data: { runsCount: { increment: 1 } } }).catch(() => {});
  const ctx = await loadContext(prisma, target.leadId, null);
  const applied = await settle(deps, target, run, graph, ctx, startFlow(graph, ctx));
  // A flow that sends nothing and goes straight to the AI leaves the message to the AI
  return { handled: applied.sent > 0 || !!applied.handoff, handoff: applied.handoff };
}

/**
 * Decides what flows do with an incoming customer message.
 * Keywords start (or restart) their flow; an open menu or question takes the reply;
 * a brand-new customer starts the "new customer" flow.
 */
export async function handleInboundForFlows(
  deps: FlowDeps,
  target: FlowTarget,
  text: string,
  isNewCustomer: boolean,
): Promise<InboundFlowOutcome> {
  const { prisma } = deps;
  const flows = (await prisma.flow.findMany({
    where: { tenantId: target.tenantId, enabled: true },
    select: { id: true, graph: true, trigger: true, keywords: true, enabled: true },
    orderBy: { updatedAt: 'desc' },
  })) as FlowRow[];

  const active = await prisma.flowRun.findFirst({
    where: { tenantId: target.tenantId, conversationId: target.conversationId, status: { in: ACTIVE } },
    orderBy: { updatedAt: 'desc' },
  });

  const cancelActive = async () => {
    if (active) {
      await prisma.flowRun.updateMany({
        where: { tenantId: target.tenantId, conversationId: target.conversationId, status: { in: ACTIVE } },
        data: { status: 'CANCELLED', resumeAt: null },
      });
    }
  };

  // 1. A keyword always starts its flow, even mid-way through another one
  const keywordFlow = flows.find((f) => f.trigger === 'KEYWORD' && matchesKeyword(text, f.keywords));
  if (keywordFlow) {
    const graph = parseGraph(keywordFlow.graph);
    if (graph) {
      await cancelActive();
      return begin(deps, target, keywordFlow, graph);
    }
  }

  // 2. Continue an open run
  if (active) {
    const flow = flows.find((f) => f.id === active.flowId);
    const graph = flow ? parseGraph(flow.graph) : null;
    const expired = active.status === 'AWAITING' && Date.now() - active.updatedAt.getTime() > AWAITING_EXPIRY_MS;

    if (!graph || expired) {
      await cancelActive();
    } else if (active.status === 'WAITING') {
      // A reply during a follow-up wait cancels the follow-up when the owner chose that
      if (active.cancelOnReply) await cancelActive();
      return { handled: false };
    } else {
      const ctx = await loadContext(prisma, target.leadId, active.vars);
      const result = continueFlow(graph, { status: 'AWAITING', currentNodeId: active.currentNodeId }, text, ctx);

      if (result.unmatched) {
        const attempts = active.attempts + 1;
        if (attempts >= MAX_UNMATCHED) {
          await cancelActive();
          return { handled: false };
        }
        await prisma.flowRun.update({ where: { id: active.id }, data: { attempts } });
        return { handled: false, reprompt: result.unmatched.reprompt };
      }

      const applied = await settle(deps, target, active, graph, ctx, result);
      if (applied.sent > 0 || applied.handoff) return { handled: true, handoff: applied.handoff };
      // Flow ended into the AI without sending anything: the AI answers, using the chosen option
      return { handled: false, aiText: ctx.lastAnswer && ctx.lastAnswer !== text ? ctx.lastAnswer : undefined };
    }
  }

  // 3. New customers get the welcome flow
  if (isNewCustomer) {
    const welcome = flows.find((f) => f.trigger === 'NEW_CUSTOMER');
    const graph = welcome ? parseGraph(welcome.graph) : null;
    if (welcome && graph) return begin(deps, target, welcome, graph);
  }

  return { handled: false };
}

/** Continues a run whose wait timer is due. Returns false when there was nothing to do. */
export async function resumeWaitingRun(
  deps: FlowDeps,
  job: FlowTimerJobPayload,
): Promise<{ resumed: boolean; handoff?: { text?: string }; target?: FlowTarget }> {
  const { prisma } = deps;
  const run = await prisma.flowRun.findUnique({ where: { id: job.runId } });
  if (!run || run.tenantId !== job.tenantId || run.status !== 'WAITING' || !run.resumeAt) return { resumed: false };
  // An older timer for a run that has since moved on
  if (run.resumeAt.toISOString() !== job.resumeAt) return { resumed: false };

  const [flow, conversation] = await Promise.all([
    prisma.flow.findUnique({ where: { id: run.flowId }, select: { graph: true, enabled: true } }),
    prisma.conversation.findUnique({ where: { id: run.conversationId }, select: { mode: true, leadId: true } }),
  ]);
  const graph = flow?.enabled ? parseGraph(flow.graph) : null;
  if (!graph || !conversation || conversation.mode === 'HUMAN') {
    await prisma.flowRun.update({ where: { id: run.id }, data: { status: 'CANCELLED', resumeAt: null } });
    return { resumed: false };
  }

  const target: FlowTarget = {
    tenantId: run.tenantId,
    conversationId: run.conversationId,
    leadId: conversation.leadId,
    remoteJid: run.remoteJid,
  };
  const ctx = await loadContext(prisma, conversation.leadId, run.vars);
  const result = continueFlow(graph, { status: 'WAITING', currentNodeId: run.currentNodeId }, null, ctx);
  const applied = await settle(deps, target, run, graph, ctx, result);
  logger.info({ tenantId: run.tenantId, runId: run.id, sent: applied.sent }, 'Resumed flow after wait');
  return { resumed: true, handoff: applied.handoff, target };
}
