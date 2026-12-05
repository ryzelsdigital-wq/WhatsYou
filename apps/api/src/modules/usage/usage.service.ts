import { Injectable, Inject, NotFoundException } from '@nestjs/common';
import { getApiEnv } from '../../config/env.schema';
import { PrismaService } from '../../prisma/prisma.module';
import { QueuesService } from '../../queues/queues.module';
import type { EffectiveLimitsDto, TenantUsageDto } from '@replymate/shared';

export class QuotaExceededError extends Error {
  constructor(
    public readonly used: number,
    public readonly limit: number,
    public readonly periodKey: string,
  ) {
    super(`Monthly AI reply quota reached (${used}/${limit}) for ${periodKey}.`);
    this.name = 'QuotaExceededError';
  }
}

export interface ConsumeReplyQuotaResult {
  allowed: boolean;
  used: number;
  limit: number;
  remaining: number;
  periodKey: string;
  notifiedOwner: boolean;
}

@Injectable()
export class UsageService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(QueuesService) private readonly queues: QueuesService,
  ) {}

  getPeriodKey(date = new Date()): string {
    const year = date.getUTCFullYear();
    const month = String(date.getUTCMonth() + 1).padStart(2, '0');
    return `${year}-${month}`;
  }

  resolveEffectiveLimits(
    tenant: {
      overrideMonthlyReplies: number | null;
      overrideMaxDocuments: number | null;
      overrideMaxNumbers: number | null;
      overrideDailySendCapPerNumber: number | null;
      plan: {
        monthlyReplies: number;
        maxDocuments: number;
        maxNumbers: number;
        dailySendCapPerNumber: number;
      };
    },
  ): EffectiveLimitsDto {
    return {
      monthlyReplies: tenant.overrideMonthlyReplies ?? tenant.plan.monthlyReplies,
      maxDocuments: tenant.overrideMaxDocuments ?? tenant.plan.maxDocuments,
      maxNumbers: tenant.overrideMaxNumbers ?? tenant.plan.maxNumbers,
      dailySendCapPerNumber:
        tenant.overrideDailySendCapPerNumber ?? tenant.plan.dailySendCapPerNumber,
    };
  }

  async getTenantUsageSummary(
    tenantId: string,
    periodKey = this.getPeriodKey(),
  ): Promise<{ limits: EffectiveLimitsDto; usage: TenantUsageDto }> {
    const tenant = await this.prisma.raw.tenant.findUnique({
      where: { id: tenantId },
      include: { plan: true },
    });
    if (!tenant) {
      throw new NotFoundException('Tenant not found.');
    }

    const usage = await this.prisma.raw.tenantUsage.upsert({
      where: { tenantId_periodKey: { tenantId, periodKey } },
      create: { tenantId, periodKey },
      update: {},
    });

    return {
      limits: this.resolveEffectiveLimits(tenant),
      usage: {
        periodKey: usage.periodKey,
        aiRepliesUsed: usage.aiRepliesUsed,
        documentsCount: usage.documentsCount,
        numbersCount: usage.numbersCount,
        limitReachedNotifiedAt: usage.limitReachedNotifiedAt
          ? usage.limitReachedNotifiedAt.toISOString()
          : null,
      },
    };
  }

  /**
   * Atomically checks monthly reply limit and consumes 1 reply if allowed.
   * When blocked at the limit, notifies the tenant owner (in-app + queued email) once per month.
   */
  async checkAndConsumeReplyQuota(tenantId: string): Promise<ConsumeReplyQuotaResult> {
    const periodKey = this.getPeriodKey();
    const env = getApiEnv();

    const outcome = await this.prisma.raw.$transaction(async (tx) => {
      const tenant = await tx.tenant.findUnique({
        where: { id: tenantId },
        include: { plan: true },
      });
      if (!tenant) {
        throw new NotFoundException('Tenant not found.');
      }

      const limits = this.resolveEffectiveLimits(tenant);

      await tx.tenantUsage.upsert({
        where: { tenantId_periodKey: { tenantId, periodKey } },
        create: { tenantId, periodKey },
        update: {},
      });

      const updated = await tx.tenantUsage.updateMany({
        where: {
          tenantId,
          periodKey,
          aiRepliesUsed: { lt: limits.monthlyReplies },
        },
        data: {
          aiRepliesUsed: { increment: 1 },
        },
      });

      const currentUsage = await tx.tenantUsage.findUniqueOrThrow({
        where: { tenantId_periodKey: { tenantId, periodKey } },
      });

      if (updated.count === 1) {
        return {
          allowed: true,
          used: currentUsage.aiRepliesUsed,
          limit: limits.monthlyReplies,
          businessName: tenant.businessName,
          shouldNotifyLimit: false,
        };
      }

      // Limit reached: claim single-fire notification lock for this billing period
      const notifyClaim = await tx.tenantUsage.updateMany({
        where: {
          tenantId,
          periodKey,
          limitReachedNotifiedAt: null,
        },
        data: {
          limitReachedNotifiedAt: new Date(),
        },
      });

      let ownerToNotify: { id: string; email: string; name: string } | null = null;
      if (notifyClaim.count === 1) {
        const owner = await tx.user.findFirst({
          where: {
            tenantId,
            role: 'CLIENT_OWNER',
            status: 'ACTIVE',
          },
          select: { id: true, email: true, name: true },
        });
        ownerToNotify = owner;

        await tx.notification.create({
          data: {
            tenantId,
            userId: owner?.id ?? null,
            type: 'USAGE_LIMIT_REACHED',
            title: 'Monthly AI reply limit reached',
            body: `You have reached your monthly quota of ${limits.monthlyReplies} AI replies for ${periodKey}. AI auto-replies are paused until renewal or upgrade.`,
            metadata: {
              periodKey,
              used: currentUsage.aiRepliesUsed,
              limit: limits.monthlyReplies,
            },
          },
        });
      }

      return {
        allowed: false,
        used: currentUsage.aiRepliesUsed,
        limit: limits.monthlyReplies,
        businessName: tenant.businessName,
        shouldNotifyLimit: notifyClaim.count === 1,
        ownerToNotify,
      };
    });

    if (!outcome.allowed && outcome.shouldNotifyLimit && outcome.ownerToNotify) {
      await this.queues.enqueueEmail({
        kind: 'SEND_USAGE_LIMIT_ALERT',
        tenantId,
        toEmail: outcome.ownerToNotify.email,
        ownerName: outcome.ownerToNotify.name,
        businessName: outcome.businessName,
        periodKey,
        usedReplies: outcome.used,
        monthlyLimit: outcome.limit,
        dashboardUrl: `${env.APP_URL}/dashboard`,
      });
    }

    return {
      allowed: outcome.allowed,
      used: outcome.used,
      limit: outcome.limit,
      remaining: Math.max(0, outcome.limit - outcome.used),
      periodKey,
      notifiedOwner: Boolean(!outcome.allowed && outcome.shouldNotifyLimit),
    };
  }
}
