import { Inject, Injectable } from '@nestjs/common';
import { requireTenantId } from '@replymate/database';
import type { HandoffKind, HandoffLogDto, HandoffLogListDto, ListHandoffLogsQuery } from '@replymate/shared';
import { PrismaService } from '../../prisma/prisma.module';

const KEEP_DAYS = 30;

@Injectable()
export class AssistantDebugService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async handoffs(query: ListHandoffLogsQuery): Promise<HandoffLogListDto> {
    const tenantId = requireTenantId();
    // Records are kept for 30 days
    await this.prisma.scoped.handoffLog
      .deleteMany({ where: { createdAt: { lt: new Date(Date.now() - KEEP_DAYS * 86_400_000) } } })
      .catch(() => {});

    const rows = await this.prisma.scoped.handoffLog.findMany({
      where: query.kind ? { kind: query.kind } : {},
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });
    const hasMore = rows.length > query.limit;
    const page = rows.slice(0, query.limit);

    const [grouped, settings, session] = await Promise.all([
      this.prisma.scoped.handoffLog.groupBy({
        by: ['kind'],
        where: { createdAt: { gte: new Date(Date.now() - 7 * 86_400_000) } },
        _count: { _all: true },
      }),
      this.prisma.scoped.tenantAiSettings.findUnique({ where: { tenantId }, select: { ownerAlertPhone: true } }),
      this.prisma.scoped.whatsAppSession.findUnique({ where: { tenantId }, select: { phoneNumber: true } }),
    ]);
    const alertDigits = settings?.ownerAlertPhone?.replace(/\D/g, '') ?? '';
    const businessDigits = session?.phoneNumber?.replace(/\D/g, '') ?? '';

    return {
      items: page.map(
        (r): HandoffLogDto => ({
          id: r.id,
          createdAt: r.createdAt.toISOString(),
          conversationId: r.conversationId,
          contactName: r.contactName,
          phoneNumber: r.phoneNumber,
          kind: r.kind as HandoffKind,
          reason: r.reason,
          question: r.question,
          confidence: r.confidence,
          sourcesFound: r.sourcesFound,
          topScore: r.topScore,
          alertStatus: r.alertStatus as HandoffLogDto['alertStatus'],
          alertNote: r.alertNote,
        }),
      ),
      nextCursor: hasMore ? (page.at(-1)?.id ?? null) : null,
      lastWeek: Object.fromEntries(grouped.map((g) => [g.kind, g._count._all])),
      alertPhoneSet: alertDigits.length >= 7,
      alertPhoneIsBusinessNumber: alertDigits.length >= 7 && !!businessDigits && alertDigits === businessDigits,
    };
  }
}
