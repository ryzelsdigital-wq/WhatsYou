import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ObjectStorageService } from '@replymate/core';
import { requireTenantId } from '@replymate/database';
import type {
  ConversationDetailDto,
  ConversationSummaryDto,
  HandoffToggleInput,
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

  async listConversations(query: InboxQueryInput): Promise<ConversationSummaryDto[]> {
    const where: Record<string, unknown> = {
      isArchived: false,
      ...(query.mode ? { mode: query.mode } : {}),
      ...(query.search
        ? {
            OR: [
              { remoteJid: { contains: query.search } },
              { lastMessagePreview: { contains: query.search } },
              { lead: { name: { contains: query.search } } },
              { lead: { phoneNumber: { contains: query.search } } },
            ],
          }
        : {}),
    };

    const rows = await this.prisma.scoped.conversation.findMany({
      where,
      orderBy: [{ lastMessageAt: 'desc' }, { updatedAt: 'desc' }],
      take: query.limit,
      include: {
        lead: {
          select: {
            id: true,
            name: true,
            phoneNumber: true,
            status: true,
            score: true,
          },
        },
      },
    });

    return rows.map((c) => ({
      id: c.id,
      leadId: c.lead.id,
      remoteJid: c.remoteJid,
      phoneNumber: c.lead.phoneNumber,
      customerName: c.lead.name,
      leadStatus: c.lead.status,
      leadScore: c.lead.score,
      mode: c.mode,
      handoffReason: c.handoffReason,
      handedOffAt: c.handedOffAt ? c.handedOffAt.toISOString() : null,
      unreadCount: c.unreadCount,
      lastMessageAt: c.lastMessageAt ? c.lastMessageAt.toISOString() : null,
      lastMessagePreview: c.lastMessagePreview,
    }));
  }

  async getConversation(conversationId: string): Promise<ConversationDetailDto> {
    const conv = await this.prisma.scoped.conversation.findUnique({
      where: { id: conversationId },
      include: {
        lead: {
          select: {
            id: true,
            name: true,
            phoneNumber: true,
            status: true,
            score: true,
            interest: true,
            city: true,
            summary: true,
          },
        },
        assignedAgent: {
          select: { name: true },
        },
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
        id: conv.id,
        leadId: conv.lead.id,
        remoteJid: conv.remoteJid,
        phoneNumber: conv.lead.phoneNumber,
        customerName: conv.lead.name,
        leadStatus: conv.lead.status,
        leadScore: conv.lead.score,
        mode: conv.mode,
        handoffReason: conv.handoffReason,
        handedOffAt: conv.handedOffAt ? conv.handedOffAt.toISOString() : null,
        unreadCount: 0,
        lastMessageAt: conv.lastMessageAt ? conv.lastMessageAt.toISOString() : null,
        lastMessagePreview: conv.lastMessagePreview,
        leadInterest: conv.lead.interest,
        leadCity: conv.lead.city,
        leadSummary: conv.lead.summary,
        assignedAgentName: conv.assignedAgent?.name ?? null,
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
