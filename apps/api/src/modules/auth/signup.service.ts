import { ConflictException, ForbiddenException, Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import bcrypt from 'bcryptjs';
import { generateRandomToken } from '@replymate/core';
import type { SignupInput } from '@replymate/shared';
import { getApiEnv } from '../../config/env.schema';
import { PrismaService } from '../../prisma/prisma.module';
import { UsageService } from '../usage/usage.service';

function slugify(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 56);
}

/** Self sign-up: creates a workspace on a free trial plus its owner. */
@Injectable()
export class SignupService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(UsageService) private readonly usage: UsageService,
  ) {}

  config(): { enabled: boolean; trialDays: number } {
    const env = getApiEnv();
    return { enabled: env.ALLOW_SELF_SIGNUP, trialDays: env.TRIAL_DAYS };
  }

  async signup(input: SignupInput, meta: { ipAddress?: string }): Promise<{ email: string; trialEndsAt: string }> {
    const env = getApiEnv();
    if (!env.ALLOW_SELF_SIGNUP) throw new ForbiddenException('Sign-up is closed. Please contact us for an account.');

    const email = input.email.toLowerCase();
    if (await this.prisma.raw.user.findUnique({ where: { email } })) {
      throw new ConflictException('An account with this email already exists. Sign in instead.');
    }
    const plan =
      (await this.prisma.raw.plan.findFirst({ where: { isActive: true, isSignupDefault: true } })) ??
      (await this.prisma.raw.plan.findFirst({ where: { isActive: true }, orderBy: { priceMonthlyCents: 'asc' } }));
    if (!plan) throw new ServiceUnavailableException('Sign-up is not available right now.');

    const base = slugify(input.businessName) || 'workspace';
    const taken = await this.prisma.raw.tenant.findUnique({ where: { slug: base } });
    const slug = taken ? `${base}-${generateRandomToken(3).toLowerCase()}` : base;
    const trialEndsAt = new Date(Date.now() + env.TRIAL_DAYS * 86_400_000);
    const passwordHash = await bcrypt.hash(input.password, 12);
    const periodKey = this.usage.getPeriodKey();

    await this.prisma.raw.$transaction(async (tx) => {
      const tenant = await tx.tenant.create({
        data: {
          name: input.businessName,
          slug,
          status: 'TRIAL',
          planId: plan.id,
          businessName: input.businessName,
          trialEndsAt,
          currentPeriodStart: new Date(),
          signupSource: 'SIGNUP',
        },
      });
      await tx.tenantUsage.create({ data: { tenantId: tenant.id, periodKey } });
      await tx.tenantAiSettings.create({ data: { tenantId: tenant.id } });
      const owner = await tx.user.create({
        data: { tenantId: tenant.id, email, name: input.name, role: 'CLIENT_OWNER', status: 'ACTIVE', passwordHash },
      });
      await tx.auditLog.create({
        data: {
          tenantId: tenant.id,
          actorUserId: owner.id,
          actorRole: 'CLIENT_OWNER',
          action: 'TENANT_SIGNED_UP',
          resourceType: 'Tenant',
          resourceId: tenant.id,
          ipAddress: meta.ipAddress?.slice(0, 64) ?? null,
          metadata: { planSlug: plan.slug },
        },
      });
    });
    return { email, trialEndsAt: trialEndsAt.toISOString() };
  }
}
