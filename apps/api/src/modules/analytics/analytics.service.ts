import { Inject, Injectable } from '@nestjs/common';
import { requireTenantId } from '@replymate/database';
import type {
  AnalyticsDashboardDto,
  AnalyticsQueryInput,
  LeadScoreType,
  LeadStatusType,
} from '@replymate/shared';
import { PrismaService } from '../../prisma/prisma.module';
import { QueuesService } from '../../queues/queues.module';

@Injectable()
export class AnalyticsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(QueuesService) private readonly queues: QueuesService,
  ) {}

  async getSummary(query: AnalyticsQueryInput): Promise<AnalyticsDashboardDto> {
    const tenantId = requireTenantId();
    const days = query.days;
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

    const [
      conversations,
      leads,
      messages,
      aiUsageAgg,
      aiConfidenceAgg,
      openUnanswered,
      blockedMessages,
    ] = await Promise.all([
      this.prisma.scoped.conversation.findMany({
        select: { mode: true, handedOffAt: true },
      }),
      this.prisma.scoped.lead.findMany({
        select: { status: true, score: true, createdAt: true },
      }),
      this.prisma.scoped.message.findMany({
        where: { createdAt: { gte: since } },
        select: { direction: true, createdAt: true },
      }),
      this.prisma.scoped.aiUsageLog.aggregate({
        where: { tenantId, createdAt: { gte: since } },
        _sum: { tokensInput: true, tokensOutput: true, costMicros: true },
      }),
      this.prisma.scoped.message.aggregate({
        where: {
          tenantId,
          direction: 'OUTBOUND',
          senderType: 'AI',
          confidenceScore: { not: null },
          createdAt: { gte: since },
        },
        _avg: { confidenceScore: true },
      }),
      this.prisma.scoped.unansweredQuestion.findMany({
        where: { status: 'OPEN' },
        orderBy: { createdAt: 'desc' },
        take: 8,
        select: { id: true, questionText: true, reason: true, createdAt: true },
      }),
      // Count of declined customer messages; output filtering and spam limits are not counted here
      this.prisma.scoped.guardEvent.count({
        where: {
          tenantId,
          createdAt: { gte: since },
          kind: { in: ['OFF_TOPIC', 'INJECTION', 'CODE_REQUEST', 'CHECK_FAILED'] },
        },
      }),
    ]);

    const leadsByStatus: Record<LeadStatusType, number> = {
      NEW: 0,
      INTERESTED: 0,
      FOLLOW_UP: 0,
      CONVERTED: 0,
      LOST: 0,
    };
    const leadsByScore: Record<LeadScoreType, number> = {
      HOT: 0,
      WARM: 0,
      COLD: 0,
    };

    for (const l of leads) {
      leadsByStatus[l.status] += 1;
      leadsByScore[l.score] += 1;
    }

    const seriesMap = new Map<
      string,
      { date: string; inbound: number; outbound: number; newLeads: number; handoffs: number }
    >();
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(Date.now() - i * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      seriesMap.set(d, { date: d, inbound: 0, outbound: 0, newLeads: 0, handoffs: 0 });
    }

    let inboundMessages = 0;
    let outboundMessages = 0;
    for (const m of messages) {
      const key = m.createdAt.toISOString().slice(0, 10);
      const bucket = seriesMap.get(key);
      if (m.direction === 'INBOUND') {
        inboundMessages += 1;
        if (bucket) bucket.inbound += 1;
      } else {
        outboundMessages += 1;
        if (bucket) bucket.outbound += 1;
      }
    }

    for (const l of leads) {
      const key = l.createdAt.toISOString().slice(0, 10);
      const bucket = seriesMap.get(key);
      if (bucket) bucket.newLeads += 1;
    }

    let humanHandoffs = 0;
    let aiActiveChats = 0;
    for (const c of conversations) {
      if (c.mode === 'HUMAN') humanHandoffs += 1;
      else aiActiveChats += 1;
      if (c.handedOffAt) {
        const key = c.handedOffAt.toISOString().slice(0, 10);
        const bucket = seriesMap.get(key);
        if (bucket) bucket.handoffs += 1;
      }
    }

    const totalLeads = leads.length;
    const convertedLeads = leadsByStatus.CONVERTED;
    const conversionRatePct =
      totalLeads > 0 ? Number(((convertedLeads / totalLeads) * 100).toFixed(1)) : 0;

    return {
      periodDays: days,
      overview: {
        totalConversations: conversations.length,
        totalLeads,
        convertedLeads,
        conversionRatePct,
        humanHandoffs,
        aiActiveChats,
        inboundMessages,
        outboundMessages,
        avgConfidencePct:
          aiConfidenceAgg._avg.confidenceScore !== null &&
          aiConfidenceAgg._avg.confidenceScore !== undefined
            ? Number((aiConfidenceAgg._avg.confidenceScore * 100).toFixed(1))
            : null,
        totalTokensInput: aiUsageAgg._sum.tokensInput ?? 0,
        totalTokensOutput: aiUsageAgg._sum.tokensOutput ?? 0,
        estimatedCostUsd: Number((((aiUsageAgg._sum.costMicros ?? 0) / 1_000_000)).toFixed(4)),
        openUnansweredCount: openUnanswered.length,
        blockedMessages,
      },
      leadsByStatus,
      leadsByScore,
      dailySeries: Array.from(seriesMap.values()),
      topUnanswered: openUnanswered.map((u) => ({
        id: u.id,
        questionText: u.questionText,
        reason: u.reason,
        createdAt: u.createdAt.toISOString(),
      })),
    };
  }

  async triggerDailySummaryNow(): Promise<{ queued: true }> {
    const tenantId = requireTenantId();
    await this.queues.enqueueDailySummary({ tenantId, force: true });
    return { queued: true };
  }
}
