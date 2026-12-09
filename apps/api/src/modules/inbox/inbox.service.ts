import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ObjectStorageService } from '@replymate/core';
import { Prisma, requireTenantId } from '@replymate/database';
import type {
  AssignConversationInput,
  ConversationDetailDto,
  ConversationSummaryDto,
  HandoffToggleInput,
  InboxAgentDto,
  InboxCountsDto,
  InboxQueryInput,
  MessageItemDto,
  SendInboxReplyInput,
} from '@replymate/shared';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { getApiEnv } from '../../config/env.schema';
import { PrismaService } from '../../prisma/prisma.module';
import { QueuesService } from '../../queues/queues.module';
import { UsageService } from '../usage/usage.service';
import { InboxEventsService } from './inbox-events.service';

@Injectable()
export class InboxService {
  private storageClient: ObjectStorageService | undefined;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(QueuesService) private readonly queues: QueuesService,
    @Inject(UsageService) private readonly usageService: UsageService,
    @Inject(InboxEventsService) private readonly events: InboxEventsService,
  ) {}

  // Created on first use so the service can be constructed without storage config
  private get storage(): ObjectStorageService {
    if (!this.storageClient) {
      const env = getApiEnv();
      this.storageClient = new ObjectStorageService({
        accountId: env.R2_ACCOUNT_ID,
        endpoint: env.R2_ENDPOINT,
        accessKeyId: env.R2_ACCESS_KEY_ID,
        secretAccessKey: env.R2_SECRET_ACCESS_KEY,
        bucketName: env.R2_BUCKET_NAME,
        nodeEnv: env.NODE_ENV,
      });
    }
    return this.storageClient;
  }

  private where(query: Pick<InboxQueryInput, 'view' | 'tag' | 'search' | 'mode'>, actorId: string): Prisma.ConversationWhereInput {
    const and: Prisma.ConversationWhereInput[] = [];
    switch (query.view) {
      case 'closed':
        and.push({ isArchived: true });
        break;
      case 'needs_you':
        and.push({ isArchived: false, mode: 'HUMAN' });
        break;
      case 'ai':
        and.push({ isArchived: false, mode: 'AI' });
        break;
      case 'mine':
        and.push({ isArchived: false, assignedAgentId: actorId });
        break;
      case 'unassigned':
        and.push({ isArchived: false, assignedAgentId: null });
        break;
      case 'unread':
        and.push({ isArchived: false, unreadCount: { gt: 0 } });
        break;
      default:
        and.push({ isArchived: false });
    }
    if (query.mode) and.push({ mode: query.mode });
    if (query.tag) and.push({ lead: { tags: { array_contains: [query.tag] } } });
    if (query.search) {
      and.push({
        OR: [
          { remoteJid: { contains: query.search } },
          { lead: { phoneNumber: { contains: query.search } } },
          { lead: { contactName: { contains: query.search } } },
        ],
      });
    }
    return { AND: and };
  }

  private summary(c: {
    id: string;
    remoteJid: string;
    mode: 'AI' | 'HUMAN';
    handoffReason: string | null;
    handedOffAt: Date | null;
    unreadCount: number;
    lastMessageAt: Date | null;
    lastMessagePreview: string | null;
    assignedAgentId: string | null;
    aiMutedUntil: Date | null;
    isArchived: boolean;
    assignedAgent?: { name: string } | null;
    lead: { id: string; name: string | null; contactName: string | null; phoneNumber: string; status: ConversationSummaryDto['leadStatus']; score: ConversationSummaryDto['leadScore']; tags: Prisma.JsonValue };
  }): ConversationSummaryDto {
    const tags = Array.isArray(c.lead.tags) ? c.lead.tags.filter((t): t is string => typeof t === 'string') : [];
    return {
      id: c.id,
      leadId: c.lead.id,
      remoteJid: c.remoteJid,
      phoneNumber: c.lead.phoneNumber,
      customerName: c.lead.name || c.lead.contactName,
      leadStatus: c.lead.status,
      leadScore: c.lead.score,
      mode: c.mode,
      handoffReason: c.handoffReason,
      handedOffAt: c.handedOffAt ? c.handedOffAt.toISOString() : null,
      unreadCount: c.unreadCount,
      lastMessageAt: c.lastMessageAt ? c.lastMessageAt.toISOString() : null,
      lastMessagePreview: c.lastMessagePreview,
      tags,
      assignedAgentId: c.assignedAgentId,
      assignedAgentName: c.assignedAgent?.name ?? null,
      aiMutedUntil: c.aiMutedUntil && c.aiMutedUntil > new Date() ? c.aiMutedUntil.toISOString() : null,
      isClosed: c.isArchived,
    };
  }

  private static readonly LEAD_SELECT = {
    id: true,
    name: true,
    contactName: true,
    phoneNumber: true,
    status: true,
    score: true,
    tags: true,
  } as const;

  async listConversations(query: InboxQueryInput, actorId: string): Promise<ConversationSummaryDto[]> {
    // Names are stored encrypted, so name search runs on the fetched page
    const nameSearch = query.search?.toLowerCase();
    const base = this.where({ ...query, search: undefined }, actorId);
    const rows = await this.prisma.scoped.conversation.findMany({
      where: nameSearch ? base : this.where(query, actorId),
      orderBy:
        query.sort === 'oldest'
          ? [{ lastMessageAt: 'asc' }, { updatedAt: 'asc' }]
          : [{ lastMessageAt: 'desc' }, { updatedAt: 'desc' }],
      take: nameSearch ? 500 : query.limit,
      include: { lead: { select: InboxService.LEAD_SELECT }, assignedAgent: { select: { name: true } } },
    });
    let list = rows.map((c) => this.summary(c));
    if (nameSearch) {
      list = list
        .filter(
          (c) =>
            c.phoneNumber.includes(nameSearch) ||
            (c.customerName ?? '').toLowerCase().includes(nameSearch) ||
            (c.lastMessagePreview ?? '').toLowerCase().includes(nameSearch) ||
            c.tags.some((t) => t.toLowerCase().includes(nameSearch)),
        )
        .slice(0, query.limit);
    }
    return list;
  }

  async counts(actorId: string): Promise<InboxCountsDto> {
    const c = (view: InboxQueryInput['view']) => this.prisma.scoped.conversation.count({ where: this.where({ view }, actorId) });
    const [all, needsYou, mine, unassigned, unread, closed] = await Promise.all([
      c('all'),
      c('needs_you'),
      c('mine'),
      c('unassigned'),
      c('unread'),
      c('closed'),
    ]);
    return { all, needsYou, mine, unassigned, unread, closed };
  }

  async agents(): Promise<InboxAgentDto[]> {
    const tenantId = requireTenantId();
    const users = await this.prisma.scoped.user.findMany({
      where: { tenantId, status: 'ACTIVE', role: { in: ['CLIENT_OWNER', 'CLIENT_AGENT'] } },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });
    return users;
  }

  async assign(actor: AuthenticatedUser, conversationId: string, input: AssignConversationInput): Promise<ConversationSummaryDto> {
    const tenantId = requireTenantId();
    const conv = await this.prisma.scoped.conversation.findUnique({ where: { id: conversationId } });
    if (!conv) throw new NotFoundException('Conversation not found.');
    if (input.userId) {
      const user = await this.prisma.scoped.user.findFirst({ where: { id: input.userId, tenantId, status: 'ACTIVE' } });
      if (!user) throw new BadRequestException('That team member was not found.');
    }
    const updated = await this.prisma.scoped.conversation.update({
      where: { id: conv.id },
      data: { assignedAgentId: input.userId },
      include: { lead: { select: InboxService.LEAD_SELECT }, assignedAgent: { select: { name: true } } },
    });
    await this.prisma.scoped.auditLog.create({
      data: {
        tenantId,
        actorUserId: actor.id,
        actorRole: actor.role,
        action: 'CONVERSATION_ASSIGN',
        resourceType: 'Conversation',
        resourceId: conv.id,
      },
    });
    await this.events.publish({ type: 'updated', tenantId, conversationId: conv.id, timestamp: new Date().toISOString() });
    return this.summary(updated);
  }

  /** Closed chats leave the main list and reopen by themselves when the customer writes again. */
  async setClosed(conversationId: string, closed: boolean): Promise<ConversationSummaryDto> {
    const tenantId = requireTenantId();
    const conv = await this.prisma.scoped.conversation.findUnique({ where: { id: conversationId } });
    if (!conv) throw new NotFoundException('Conversation not found.');
    const updated = await this.prisma.scoped.conversation.update({
      where: { id: conv.id },
      data: { isArchived: closed, ...(closed ? { unreadCount: 0 } : {}) },
      include: { lead: { select: InboxService.LEAD_SELECT }, assignedAgent: { select: { name: true } } },
    });
    await this.events.publish({ type: 'updated', tenantId, conversationId: conv.id, timestamp: new Date().toISOString() });
    return this.summary(updated);
  }

  async getConversation(conversationId: string): Promise<ConversationDetailDto> {
    const conv = await this.prisma.scoped.conversation.findUnique({
      where: { id: conversationId },
      include: {
        lead: {
          select: {
            ...InboxService.LEAD_SELECT,
            interest: true,
            city: true,
            summary: true,
            budget: true,
            notes: true,
          },
        },
        assignedAgent: { select: { name: true } },
      },
    });

    if (!conv) {
      throw new NotFoundException('Conversation not found.');
    }

    const [messages] = await Promise.all([
      this.prisma.scoped.message.findMany({
        where: { conversationId: conv.id },
        orderBy: { createdAt: 'asc' },
        take: 150,
        include: {
          senderUser: {
            select: { name: true },
          },
        },
      }),
      conv.unreadCount > 0
        ? this.prisma.scoped.conversation.update({
            where: { id: conv.id },
            data: { unreadCount: 0 },
          })
        : Promise.resolve(null),
    ]);

    return {
      conversation: {
        ...this.summary({ ...conv, unreadCount: 0 }),
        customerName: conv.lead.name,
        leadInterest: conv.lead.interest,
        leadCity: conv.lead.city,
        leadSummary: conv.lead.summary,
        leadBudget: conv.lead.budget,
        leadNotes: conv.lead.notes,
        savedName: conv.lead.contactName,
      },
      messages: messages.map((m) => ({
        id: m.id,
        conversationId: m.conversationId,
        direction: m.direction,
        senderType: m.senderType,
        senderUserName: m.senderUser?.name ?? null,
        messageType: m.messageType,
        content: m.content,
        transcript: m.transcript,
        status: m.status,
        errorMessage: m.errorMessage,
        aiModelUsed: m.aiModelUsed,
        confidenceScore: m.confidenceScore,
        sentAt: m.sentAt ? m.sentAt.toISOString() : null,
        createdAt: m.createdAt.toISOString(),
      })),
    };
  }

  async sendHumanReply(
    actor: AuthenticatedUser,
    conversationId: string,
    input: SendInboxReplyInput,
  ): Promise<MessageItemDto> {
    const tenantId = requireTenantId();
    const conv = await this.prisma.scoped.conversation.findUnique({
      where: { id: conversationId },
    });
    if (!conv) {
      throw new NotFoundException('Conversation not found.');
    }

    const session = await this.prisma.scoped.whatsAppSession.findUnique({
      where: { tenantId },
    });
    if (!session || session.status !== 'CONNECTED' || !session.phoneNumber) {
      throw new BadRequestException('WhatsApp must be CONNECTED before sending messages.');
    }

    const contact = await this.prisma.scoped.whatsAppContact.findUnique({
      where: {
        tenantId_remoteJid: { tenantId, remoteJid: conv.remoteJid },
      },
    });
    if (!contact) {
      throw new ForbiddenException(
        'Anti-ban policy: recipient has not initiated inbound contact first.',
      );
    }

    const summary = await this.usageService.getTenantUsageSummary(tenantId);
    const dateKey = new Date().toISOString().slice(0, 10);
    const quota = await this.prisma.scoped.whatsAppDailyQuota.findUnique({
      where: {
        tenantId_phoneNumber_dateKey: {
          tenantId,
          phoneNumber: session.phoneNumber,
          dateKey,
        },
      },
    });
    if ((quota?.sentCount ?? 0) >= summary.limits.dailySendCapPerNumber) {
      throw new ForbiddenException(
        `Daily anti-ban send cap (${summary.limits.dailySendCapPerNumber}) reached for ${session.phoneNumber}.`,
      );
    }

    const saved = await this.prisma.raw.$transaction(async (tx) => {
      if (conv.mode !== 'HUMAN') {
        await tx.conversation.update({
          where: { id: conv.id },
          data: {
            mode: 'HUMAN',
            handedOffByUserId: actor.id,
            handedOffAt: new Date(),
            handoffReason: 'Human agent replied manually',
            assignedAgentId: actor.id,
            unreadCount: 0,
            lastMessageAt: new Date(),
            lastMessagePreview: input.text.slice(0, 140),
          },
        });
      } else {
        await tx.conversation.update({
          where: { id: conv.id },
          data: {
            unreadCount: 0,
            lastMessageAt: new Date(),
            lastMessagePreview: input.text.slice(0, 140),
          },
        });
      }

      const message = await tx.message.create({
        data: {
          tenantId,
          conversationId: conv.id,
          direction: 'OUTBOUND',
          senderType: 'HUMAN_AGENT',
          senderUserId: actor.id,
          messageType: 'TEXT',
          content: input.text,
          status: 'QUEUED',
        },
      });

      await tx.auditLog.create({
        data: {
          tenantId,
          actorUserId: actor.id,
          actorRole: actor.role,
          action: 'INBOX_HUMAN_REPLY',
          resourceType: 'Conversation',
          resourceId: conv.id,
        },
      });

      return message;
    });

    await this.queues.enqueueOutgoingMessage({
      tenantId,
      remoteJid: conv.remoteJid,
      text: input.text,
      isOwnerSystemAlert: false,
      correlationId: `inbox_${saved.id}`,
      messageId: saved.id,
      conversationId: conv.id,
    });

    await this.events.publish({
      type: 'message',
      tenantId,
      conversationId: conv.id,
      timestamp: new Date().toISOString(),
    });

    return {
      id: saved.id,
      conversationId: saved.conversationId,
      direction: saved.direction,
      senderType: saved.senderType,
      senderUserName: actor.name,
      messageType: saved.messageType,
      content: saved.content,
      transcript: saved.transcript,
      status: saved.status,
      errorMessage: saved.errorMessage,
      aiModelUsed: saved.aiModelUsed,
      confidenceScore: saved.confidenceScore,
      sentAt: null,
      createdAt: saved.createdAt.toISOString(),
    };
  }

  async handoffToHuman(
    actor: AuthenticatedUser,
    conversationId: string,
    input: HandoffToggleInput,
  ): Promise<{ mode: 'HUMAN' }> {
    const tenantId = requireTenantId();
    const conv = await this.prisma.scoped.conversation.findUnique({
      where: { id: conversationId },
    });
    if (!conv) {
      throw new NotFoundException('Conversation not found.');
    }

    await this.prisma.scoped.conversation.update({
      where: { id: conv.id },
      data: {
        mode: 'HUMAN',
        handedOffByUserId: actor.id,
        handedOffAt: new Date(),
        assignedAgentId: actor.id,
        handoffReason: input.reason?.trim() || 'Manual agent takeover',
      },
    });

    if (conv.mode === 'AI') {
      // Shown in Assistant Debugging next to the automatic handoffs
      const lead = await this.prisma.scoped.lead.findUnique({ where: { id: conv.leadId }, select: { name: true, phoneNumber: true } });
      await this.prisma.scoped.handoffLog
        .create({
          data: {
            tenantId,
            conversationId: conv.id,
            leadId: conv.leadId,
            phoneNumber: (lead?.phoneNumber ?? '').slice(0, 32),
            contactName: lead?.name?.slice(0, 255) ?? null,
            kind: 'TEAM',
            reason: `${actor.name || 'A team member'} took over the chat from the Inbox.`,
            alertStatus: 'NOT_NEEDED',
          },
        })
        .catch(() => {});
    }

    await this.prisma.scoped.auditLog.create({
      data: {
        tenantId,
        actorUserId: actor.id,
        actorRole: actor.role,
        action: 'CONVERSATION_HANDOFF_HUMAN',
        resourceType: 'Conversation',
        resourceId: conv.id,
      },
    });

    await this.events.publish({
      type: 'handoff',
      tenantId,
      conversationId: conv.id,
      timestamp: new Date().toISOString(),
    });

    return { mode: 'HUMAN' };
  }

  async resumeAi(
    actor: AuthenticatedUser,
    conversationId: string,
  ): Promise<{ mode: 'AI' }> {
    const tenantId = requireTenantId();
    const conv = await this.prisma.scoped.conversation.findUnique({
      where: { id: conversationId },
    });
    if (!conv) {
      throw new NotFoundException('Conversation not found.');
    }

    await this.prisma.scoped.conversation.update({
      where: { id: conv.id },
      data: {
        mode: 'AI',
        aiResumedAt: new Date(),
        handoffReason: null,
        // Resuming also lifts a pause caused by off-topic messages
        aiMutedUntil: null,
        guardStrikes: 0,
        guardStrikeAt: null,
      },
    });

    await this.prisma.scoped.auditLog.create({
      data: {
        tenantId,
        actorUserId: actor.id,
        actorRole: actor.role,
        action: 'CONVERSATION_RESUME_AI',
        resourceType: 'Conversation',
        resourceId: conv.id,
      },
    });

    await this.events.publish({
      type: 'resume_ai',
      tenantId,
      conversationId: conv.id,
      timestamp: new Date().toISOString(),
    });

    return { mode: 'AI' };
  }

  /**
   * Deletes a chat and all its messages (and stored media) for this tenant.
   * The lead record is kept; a new message from the same contact starts a fresh chat.
   */
  async deleteConversation(
    actor: AuthenticatedUser,
    conversationId: string,
  ): Promise<{ deleted: true }> {
    const tenantId = requireTenantId();
    const conv = await this.prisma.scoped.conversation.findUnique({
      where: { id: conversationId },
    });
    if (!conv) {
      throw new NotFoundException('Conversation not found.');
    }

    const media = await this.prisma.scoped.message.findMany({
      where: { conversationId: conv.id, mediaStorageKey: { not: null } },
      select: { mediaStorageKey: true },
    });

    // Messages are removed by the ON DELETE CASCADE relation
    await this.prisma.scoped.conversation.delete({ where: { id: conv.id } });

    for (const m of media) {
      if (m.mediaStorageKey) await this.storage.deleteObject(m.mediaStorageKey).catch(() => {});
    }

    await this.prisma.scoped.auditLog.create({
      data: {
        tenantId,
        actorUserId: actor.id,
        actorRole: actor.role,
        action: 'CONVERSATION_DELETED',
        resourceType: 'Conversation',
        resourceId: conv.id,
        metadata: { mediaFiles: media.length },
      },
    });

    await this.events.publish({
      type: 'deleted',
      tenantId,
      conversationId: conv.id,
      timestamp: new Date().toISOString(),
    });

    return { deleted: true };
  }
}
