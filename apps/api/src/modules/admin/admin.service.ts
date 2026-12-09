import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  createRedactedLogger,
  generateRandomToken,
  loadGuardDefaults,
  saveGuardDefaults,
  sha256Hex,
} from '@replymate/core';
import type {
  CreateTenantInput,
  GuardDefaultsInput,
  GuardTotalsDto,
  ListTenantsQuery,
  UpdatePlanInput,
  UpdateTenantInput,
  UpdateTenantStatusInput,
} from '@replymate/shared';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { getApiEnv } from '../../config/env.schema';
import { PrismaService } from '../../prisma/prisma.module';
import { QueuesService } from '../../queues/queues.module';
import { UsageService } from '../usage/usage.service';

const logger = createRedactedLogger('api-admin');
const INVITE_TTL_HOURS = 48;

function slugify(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 56);
}

@Injectable()
export class AdminService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(QueuesService) private readonly queues: QueuesService,
    @Inject(UsageService) private readonly usageService: UsageService,
  ) {}

  async listPlans() {
    return this.prisma.scoped.plan.findMany({
      orderBy: { priceMonthlyCents: 'asc' },
    });
  }

  async updatePlan(planId: string, input: UpdatePlanInput, actor: AuthenticatedUser) {
    const existing = await this.prisma.raw.plan.findUnique({ where: { id: planId } });
    if (!existing) {
      throw new NotFoundException('Plan not found.');
    }

    const updated = await this.prisma.raw.$transaction(async (tx) => {
      // Only one plan can be the sign-up plan
      if (input.isSignupDefault) await tx.plan.updateMany({ where: { NOT: { id: planId } }, data: { isSignupDefault: false } });
      return tx.plan.update({ where: { id: planId }, data: input });
    });

    await this.prisma.raw.auditLog.create({
      data: {
        tenantId: null,
        actorUserId: actor.id,
        actorRole: actor.role,
        action: 'PLAN_UPDATED',
        resourceType: 'Plan',
        resourceId: planId,
        metadata: { slug: updated.slug },
      },
    });

    return updated;
  }

  async listTenants(query: ListTenantsQuery) {
    const periodKey = this.usageService.getPeriodKey();
    const where: Record<string, unknown> = {};

    if (query.status) {
      where.status = query.status;
    }
    if (query.planId) {
      where.planId = query.planId;
    }
    if (query.search) {
      where.OR = [
        { name: { contains: query.search } },
        { businessName: { contains: query.search } },
        { slug: { contains: query.search } },
        {
          users: {
            some: {
              role: 'CLIENT_OWNER',
              email: { contains: query.search },
            },
          },
        },
      ];
    }

    const skip = (query.page - 1) * query.pageSize;

    const [total, tenants] = await Promise.all([
      this.prisma.raw.tenant.count({ where }),
      this.prisma.raw.tenant.findMany({
        where,
        skip,
        take: query.pageSize,
        orderBy: { createdAt: 'desc' },
        include: {
          plan: true,
          users: {
            where: { role: 'CLIENT_OWNER' },
            select: {
              id: true,
              email: true,
              name: true,
              status: true,
              totpEnabled: true,
              lastLoginAt: true,
            },
            take: 1,
          },
          usageRecords: {
            where: { periodKey },
            take: 1,
          },
        },
      }),
    ]);

    return {
      total,
      page: query.page,
      pageSize: query.pageSize,
      items: tenants.map((t) => {
        const usage = t.usageRecords[0];
        return {
          id: t.id,
          name: t.name,
          slug: t.slug,
          businessName: t.businessName,
          status: t.status,
          plan: { id: t.plan.id, name: t.plan.name, slug: t.plan.slug },
          limits: this.usageService.resolveEffectiveLimits(t),
          owner: t.users[0] ?? null,
          currentUsage: {
            periodKey,
            aiRepliesUsed: usage?.aiRepliesUsed ?? 0,
            documentsCount: usage?.documentsCount ?? 0,
            numbersCount: usage?.numbersCount ?? 0,
          },
          createdAt: t.createdAt,
        };
      }),
    };
  }

  async createTenant(input: CreateTenantInput, actor: AuthenticatedUser) {
    const plan = await this.prisma.raw.plan.findUnique({ where: { id: input.planId } });
    if (!plan || !plan.isActive) {
      throw new BadRequestException('Selected plan is invalid or inactive.');
    }

    const existingEmail = await this.prisma.raw.user.findUnique({
      where: { email: input.ownerEmail.toLowerCase() },
    });
    if (existingEmail) {
      throw new ConflictException('A user with this owner email already exists.');
    }

    let baseSlug = input.slug ? input.slug : slugify(input.name);
    if (!baseSlug) baseSlug = `tenant-${Date.now()}`;
    const existingSlug = await this.prisma.raw.tenant.findUnique({ where: { slug: baseSlug } });
    const finalSlug = existingSlug ? `${baseSlug}-${generateRandomToken(3).toLowerCase()}` : baseSlug;

    const rawInviteToken = generateRandomToken(32);
    const inviteExpiresAt = new Date(Date.now() + INVITE_TTL_HOURS * 60 * 60 * 1000);
    const periodKey = this.usageService.getPeriodKey();

    const created = await this.prisma.raw.$transaction(async (tx) => {
      const tenant = await tx.tenant.create({
        data: {
          name: input.name,
          slug: finalSlug,
          status: input.status,
          planId: plan.id,
          businessName: input.businessName,
          businessDescription: input.businessDescription ?? null,
          timezone: input.timezone,
          overrideMonthlyReplies: input.overrideMonthlyReplies ?? null,
          overrideMaxDocuments: input.overrideMaxDocuments ?? null,
          overrideMaxNumbers: input.overrideMaxNumbers ?? null,
          currentPeriodStart: new Date(),
        },
        include: { plan: true },
      });

      await tx.tenantUsage.create({
        data: { tenantId: tenant.id, periodKey },
      });

      await tx.tenantAiSettings.create({
        data: {
          tenantId: tenant.id,
          timezone: input.timezone,
        },
      });

      const owner = await tx.user.create({
        data: {
          tenantId: tenant.id,
          email: input.ownerEmail.toLowerCase(),
          name: input.ownerName,
          role: 'CLIENT_OWNER',
          status: 'PENDING_INVITE',
        },
      });

      await tx.inviteToken.create({
        data: {
          userId: owner.id,
          tenantId: tenant.id,
          tokenHash: sha256Hex(rawInviteToken),
          expiresAt: inviteExpiresAt,
        },
      });

      await tx.auditLog.create({
        data: {
          tenantId: tenant.id,
          actorUserId: actor.id,
          actorRole: actor.role,
          action: 'TENANT_CREATED',
          resourceType: 'Tenant',
          resourceId: tenant.id,
          metadata: { planSlug: plan.slug },
        },
      });

      return { tenant, owner };
    });

    const env = getApiEnv();
    const inviteUrl = `${env.APP_URL}/accept-invite?token=${encodeURIComponent(rawInviteToken)}`;
    await this.queues.enqueueEmail({
      kind: 'SEND_INVITE',
      tenantId: created.tenant.id,
      toEmail: created.owner.email,
      recipientName: created.owner.name,
      businessName: created.tenant.businessName,
      inviteUrl,
      expiresHours: INVITE_TTL_HOURS,
    });

    logger.info(
      { tenantId: created.tenant.id, actorId: actor.id },
      'Created tenant and queued owner invite',
    );

    return {
      tenant: {
        ...created.tenant,
        limits: this.usageService.resolveEffectiveLimits(created.tenant),
      },
      owner: {
        id: created.owner.id,
        email: created.owner.email,
        name: created.owner.name,
        status: created.owner.status,
      },
      inviteUrl,
    };
  }

  async getTenant(tenantId: string) {
    const tenant = await this.prisma.raw.tenant.findUnique({
      where: { id: tenantId },
      include: {
        plan: true,
        users: {
          select: {
            id: true,
            email: true,
            name: true,
            role: true,
            status: true,
            lastLoginAt: true,
            createdAt: true,
          },
          orderBy: { createdAt: 'asc' },
        },
        usageRecords: {
          orderBy: { periodKey: 'desc' },
          take: 6,
        },
      },
    });

    if (!tenant) {
      throw new NotFoundException('Tenant not found.');
    }

    return {
      id: tenant.id,
      name: tenant.name,
      slug: tenant.slug,
      status: tenant.status,
      planId: tenant.planId,
      plan: tenant.plan,
      businessName: tenant.businessName,
      businessDescription: tenant.businessDescription,
      timezone: tenant.timezone,
      overrideMonthlyReplies: tenant.overrideMonthlyReplies,
      overrideMaxDocuments: tenant.overrideMaxDocuments,
      overrideMaxNumbers: tenant.overrideMaxNumbers,
      limits: this.usageService.resolveEffectiveLimits(tenant),
      users: tenant.users,
      usageHistory: tenant.usageRecords.map((u) => ({
        periodKey: u.periodKey,
        aiRepliesUsed: u.aiRepliesUsed,
        documentsCount: u.documentsCount,
        numbersCount: u.numbersCount,
        tokensInput: u.tokensInput,
        tokensOutput: u.tokensOutput,
        limitReachedNotifiedAt: u.limitReachedNotifiedAt,
      })),
      createdAt: tenant.createdAt,
      updatedAt: tenant.updatedAt,
    };
  }

  async updateTenant(tenantId: string, input: UpdateTenantInput, actor: AuthenticatedUser) {
    const existing = await this.prisma.raw.tenant.findUnique({ where: { id: tenantId } });
    if (!existing) {
      throw new NotFoundException('Tenant not found.');
    }

    if (input.planId) {
      const plan = await this.prisma.raw.plan.findUnique({ where: { id: input.planId } });
      if (!plan || !plan.isActive) {
        throw new BadRequestException('Target plan is invalid or inactive.');
      }
    }

    const updated = await this.prisma.raw.tenant.update({
      where: { id: tenantId },
      data: input,
      include: { plan: true },
    });

    await this.prisma.raw.auditLog.create({
      data: {
        tenantId,
        actorUserId: actor.id,
        actorRole: actor.role,
        action: 'TENANT_UPDATED',
        resourceType: 'Tenant',
        resourceId: tenantId,
      },
    });

    return {
      ...updated,
      limits: this.usageService.resolveEffectiveLimits(updated),
    };
  }

  async updateTenantStatus(
    tenantId: string,
    input: UpdateTenantStatusInput,
    actor: AuthenticatedUser,
  ) {
    const existing = await this.prisma.raw.tenant.findUnique({ where: { id: tenantId } });
    if (!existing) {
      throw new NotFoundException('Tenant not found.');
    }

    const updated = await this.prisma.raw.$transaction(async (tx) => {
      const tenant = await tx.tenant.update({
        where: { id: tenantId },
        data: { status: input.status },
      });

      if (input.status === 'SUSPENDED' || input.status === 'CANCELLED') {
        await tx.refreshToken.updateMany({
          where: { tenantId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }

      await tx.auditLog.create({
        data: {
          tenantId,
          actorUserId: actor.id,
          actorRole: actor.role,
          action: `TENANT_STATUS_${input.status}`,
          resourceType: 'Tenant',
          resourceId: tenantId,
          metadata: input.reason ? { reason: input.reason } : undefined,
        },
      });

      return tenant;
    });

    return updated;
  }

  async resendOwnerInvite(tenantId: string, actor: AuthenticatedUser) {
    const tenant = await this.prisma.raw.tenant.findUnique({
      where: { id: tenantId },
      include: {
        users: {
          where: { role: 'CLIENT_OWNER' },
          take: 1,
        },
      },
    });

    if (!tenant || !tenant.users[0]) {
      throw new NotFoundException('Tenant owner not found.');
    }

    const owner = tenant.users[0];
    if (owner.status === 'ACTIVE') {
      throw new BadRequestException('Owner has already activated their account.');
    }

    const rawInviteToken = generateRandomToken(32);
    const inviteExpiresAt = new Date(Date.now() + INVITE_TTL_HOURS * 60 * 60 * 1000);

    await this.prisma.raw.$transaction([
      this.prisma.raw.inviteToken.updateMany({
        where: { userId: owner.id, acceptedAt: null },
        data: { expiresAt: new Date() },
      }),
      this.prisma.raw.inviteToken.create({
        data: {
          userId: owner.id,
          tenantId,
          tokenHash: sha256Hex(rawInviteToken),
          expiresAt: inviteExpiresAt,
        },
      }),
      this.prisma.raw.auditLog.create({
        data: {
          tenantId,
          actorUserId: actor.id,
          actorRole: actor.role,
          action: 'OWNER_INVITE_RESENT',
          resourceType: 'User',
          resourceId: owner.id,
        },
      }),
    ]);

    const env = getApiEnv();
    const inviteUrl = `${env.APP_URL}/accept-invite?token=${encodeURIComponent(rawInviteToken)}`;
    await this.queues.enqueueEmail({
      kind: 'SEND_INVITE',
      tenantId,
      toEmail: owner.email,
      recipientName: owner.name,
      businessName: tenant.businessName,
      inviteUrl,
      expiresHours: INVITE_TTL_HOURS,
    });

    return { sent: true, inviteUrl };
  }

  async resetTenantTwoFactor(tenantId: string, actor: AuthenticatedUser) {
    const tenant = await this.prisma.raw.tenant.findUnique({
      where: { id: tenantId },
      select: { id: true },
    });
    if (!tenant) {
      throw new NotFoundException('Tenant not found.');
    }

    await this.prisma.raw.$transaction([
      this.prisma.raw.user.updateMany({
        where: { tenantId },
        data: {
          totpEnabled: false,
          totpEncryptedSecret: null,
          totpSecretIv: null,
          totpSecretAuthTag: null,
        },
      }),
      this.prisma.raw.auditLog.create({
        data: {
          tenantId,
          actorUserId: actor.id,
          actorRole: actor.role,
          action: 'TENANT_2FA_RESET',
          resourceType: 'Tenant',
          resourceId: tenantId,
        },
      }),
    ]);

    return { reset: true };
  }

  async getTenantUsage(tenantId: string) {
    const summary = await this.usageService.getTenantUsageSummary(tenantId);
    const history = await this.prisma.raw.tenantUsage.findMany({
      where: { tenantId },
      orderBy: { periodKey: 'desc' },
      take: 12,
    });

    return {
      current: summary.usage,
      limits: summary.limits,
      history: history.map((u) => ({
        periodKey: u.periodKey,
        aiRepliesUsed: u.aiRepliesUsed,
        documentsCount: u.documentsCount,
        numbersCount: u.numbersCount,
        tokensInput: u.tokensInput,
        tokensOutput: u.tokensOutput,
        limitReachedNotifiedAt: u.limitReachedNotifiedAt,
      })),
    };
  }

  /** Global protection defaults plus platform totals. Counts only, never message content. */
  async getGuardOverview(days: number) {
    const periodDays = Math.min(Math.max(days, 1), 90);
    const since = new Date(Date.now() - periodDays * 24 * 60 * 60 * 1000);
    const defaults = await loadGuardDefaults(this.prisma.raw);
    const [grouped, perTenant, disabled, tenants] = await Promise.all([
      this.prisma.raw.guardEvent.groupBy({ by: ['kind'], where: { createdAt: { gte: since } }, _count: { _all: true } }),
      this.prisma.raw.guardEvent.groupBy({ by: ['tenantId'], where: { createdAt: { gte: since } } }),
      this.prisma.raw.tenantAiSettings.count({ where: { guardEnabled: defaults.enabled ? false : { not: true } } }),
      this.prisma.raw.tenant.count(),
    ]);
    const byKind: Record<string, number> = {};
    for (const g of grouped) byKind[g.kind] = g._count._all;
    const totals: GuardTotalsDto = {
      periodDays,
      byKind,
      total: Object.values(byKind).reduce((a, b) => a + b, 0),
      businessesProtected: Math.max(tenants - disabled, 0),
      businessesWithBlocks: perTenant.length,
    };
    return { defaults, totals };
  }

  async updateGuardDefaults(input: GuardDefaultsInput, actor: AuthenticatedUser) {
    const defaults = await saveGuardDefaults(input, this.prisma.raw);
    await this.prisma.raw.auditLog.create({
      data: {
        tenantId: null,
        actorUserId: actor.id,
        actorRole: actor.role,
        action: 'GUARD_DEFAULTS_UPDATED',
        resourceType: 'PlatformSetting',
        metadata: { fields: Object.keys(input) },
      },
    });
    return defaults;
  }
}
