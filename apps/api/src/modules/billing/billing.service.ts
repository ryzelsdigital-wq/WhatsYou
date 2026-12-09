import { BadRequestException, Inject, Injectable, Logger, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { requireTenantId } from '@replymate/database';
import {
  workspaceCanReply,
  type BillingOverviewDto,
  type CheckoutSessionDto,
  type StartCheckoutInput,
} from '@replymate/shared';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { getApiEnv } from '../../config/env.schema';
import { PrismaService } from '../../prisma/prisma.module';
import { UsageService } from '../usage/usage.service';
import { PaddleClient, PaddleError, verifyPaddleSignature } from './paddle.client';

interface PaddleSubscription {
  id: string;
  status: string;
  customer_id: string;
  custom_data?: { tenantId?: string } | null;
  items?: Array<{ price?: { id?: string; billing_cycle?: { interval?: string } } }>;
  billing_cycle?: { interval?: string };
  current_billing_period?: { starts_at?: string; ends_at?: string } | null;
  scheduled_change?: { action?: string } | null;
}

interface PaddleTransaction {
  id: string;
  status: string;
  customer_id?: string | null;
  subscription_id?: string | null;
  custom_data?: { tenantId?: string } | null;
  currency_code?: string;
  invoice_number?: string | null;
  billed_at?: string | null;
  created_at?: string;
  details?: { totals?: { grand_total?: string } };
  items?: Array<{ price?: { description?: string } }>;
}

@Injectable()
export class BillingService {
  private readonly logger = new Logger('Billing');

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(UsageService) private readonly usage: UsageService,
  ) {}

  private paddle(): PaddleClient | null {
    const env = getApiEnv();
    return env.PADDLE_API_KEY ? new PaddleClient(env.PADDLE_API_KEY, env.PADDLE_ENVIRONMENT) : null;
  }

  async overview(): Promise<BillingOverviewDto> {
    const tenantId = requireTenantId();
    const env = getApiEnv();
    const [tenant, plans, summary, members, transactions] = await Promise.all([
      this.prisma.raw.tenant.findUniqueOrThrow({ where: { id: tenantId }, include: { plan: true } }),
      this.prisma.raw.plan.findMany({ where: { isActive: true }, orderBy: { priceMonthlyCents: 'asc' } }),
      this.usage.getTenantUsageSummary(tenantId),
      this.prisma.raw.user.count({ where: { tenantId } }),
      this.prisma.scoped.billingTransaction.findMany({ orderBy: { billedAt: 'desc' }, take: 24 }),
    ]);
    const paddleEnabled = !!(env.PADDLE_API_KEY && env.PADDLE_CLIENT_TOKEN);
    const list = plans.some((p) => p.id === tenant.planId) ? plans : [tenant.plan, ...plans];
    return {
      currentPlanId: tenant.planId,
      plans: list.map((p) => ({
        id: p.id,
        name: p.name,
        description: p.description,
        priceMonthlyCents: p.priceMonthlyCents,
        priceYearlyCents: p.priceYearlyCents,
        currency: p.currency,
        monthlyReplies: p.monthlyReplies,
        maxDocuments: p.maxDocuments,
        maxTeamMembers: p.maxTeamMembers,
        maxLeads: p.maxLeads,
        canBuyMonthly: paddleEnabled && !!p.paddlePriceIdMonthly,
        canBuyYearly: paddleEnabled && !!p.paddlePriceIdYearly,
      })),
      usage: {
        aiRepliesUsed: summary.usage.aiRepliesUsed,
        monthlyReplies: summary.limits.monthlyReplies,
        documents: summary.usage.documentsCount,
        maxDocuments: summary.limits.maxDocuments,
        teamMembers: members,
        maxTeamMembers: tenant.plan.maxTeamMembers,
      },
      status: tenant.status,
      trialEndsAt: tenant.trialEndsAt?.toISOString() ?? null,
      subscription: tenant.subscriptionStatus
        ? {
            status: tenant.subscriptionStatus,
            interval: tenant.billingInterval,
            currentPeriodEnd: tenant.currentPeriodEnd?.toISOString() ?? null,
            cancelAtPeriodEnd: tenant.cancelAtPeriodEnd,
          }
        : null,
      canReply: workspaceCanReply(tenant),
      managedByAgency: !tenant.paddleSubscriptionId && tenant.signupSource === 'ADMIN',
      paddle: { enabled: paddleEnabled, environment: env.PADDLE_ENVIRONMENT, clientToken: paddleEnabled ? (env.PADDLE_CLIENT_TOKEN ?? null) : null },
      transactions: transactions.map((t) => ({
        id: t.id,
        status: t.status,
        amountCents: t.amountCents,
        currency: t.currency,
        invoiceNumber: t.invoiceNumber,
        description: t.description,
        billedAt: t.billedAt.toISOString(),
      })),
    };
  }

  /** Returns what Paddle.js needs to open checkout, or switches an existing subscription's plan. */
  async checkout(actor: AuthenticatedUser, input: StartCheckoutInput): Promise<CheckoutSessionDto | { changed: true }> {
    const tenantId = requireTenantId();
    const env = getApiEnv();
    const paddle = this.paddle();
    if (!paddle || !env.PADDLE_CLIENT_TOKEN) throw new BadRequestException('Online payments are not set up yet. Please contact us to change your plan.');
    const plan = await this.prisma.raw.plan.findFirst({ where: { id: input.planId, isActive: true } });
    const priceId = input.interval === 'year' ? plan?.paddlePriceIdYearly : plan?.paddlePriceIdMonthly;
    if (!plan || !priceId) throw new BadRequestException('This plan can’t be bought online. Please contact us.');

    const tenant = await this.prisma.raw.tenant.findUniqueOrThrow({ where: { id: tenantId } });
    const live = ['active', 'trialing', 'past_due'].includes(tenant.subscriptionStatus ?? '');
    if (tenant.paddleSubscriptionId && live) {
      try {
        await paddle.changeSubscriptionPrice(tenant.paddleSubscriptionId, priceId);
      } catch (err) {
        throw new BadRequestException(err instanceof PaddleError ? err.message : 'Could not change the plan.');
      }
      await this.prisma.raw.tenant.update({ where: { id: tenantId }, data: { planId: plan.id, billingInterval: input.interval } });
      return { changed: true };
    }
    return {
      priceId,
      clientToken: env.PADDLE_CLIENT_TOKEN,
      environment: env.PADDLE_ENVIRONMENT,
      customerEmail: actor.email,
      customData: { tenantId, planId: plan.id },
    };
  }

  async portal(): Promise<{ url: string }> {
    const tenantId = requireTenantId();
    const paddle = this.paddle();
    const tenant = await this.prisma.raw.tenant.findUniqueOrThrow({ where: { id: tenantId } });
    if (!paddle || !tenant.paddleCustomerId) throw new BadRequestException('There is no online subscription to manage yet.');
    try {
      const session = await paddle.createPortalSession(tenant.paddleCustomerId, tenant.paddleSubscriptionId ? [tenant.paddleSubscriptionId] : []);
      return { url: session.urls.general.overview };
    } catch (err) {
      throw new BadRequestException(err instanceof PaddleError ? err.message : 'Could not open the billing portal.');
    }
  }

  async invoice(id: string): Promise<{ url: string }> {
    const paddle = this.paddle();
    const row = await this.prisma.scoped.billingTransaction.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Payment not found.');
    if (!paddle) throw new BadRequestException('Online payments are not set up.');
    try {
      return { url: (await paddle.getInvoiceUrl(row.paddleTransactionId)).url };
    } catch (err) {
      throw new BadRequestException(err instanceof PaddleError ? err.message : 'Could not get the invoice.');
    }
  }

  // ---------- Webhooks ----------

  async handleWebhook(rawBody: Buffer | undefined, signature: string | undefined): Promise<{ ok: true }> {
    const env = getApiEnv();
    if (!env.PADDLE_WEBHOOK_SECRET || !rawBody || !verifyPaddleSignature(rawBody, signature, env.PADDLE_WEBHOOK_SECRET)) {
      throw new UnauthorizedException('Invalid signature.');
    }
    const event = JSON.parse(rawBody.toString()) as { event_id?: string; event_type?: string; data?: unknown };
    if (!event.event_id || !event.event_type) return { ok: true };

    // Paddle retries: apply each event once
    const already = await this.prisma.raw.billingWebhookEvent.findUnique({ where: { id: event.event_id } });
    if (already) return { ok: true };

    if (event.event_type.startsWith('subscription.')) await this.applySubscription(event.data as PaddleSubscription);
    else if (event.event_type === 'transaction.completed' || event.event_type === 'transaction.paid') {
      await this.recordTransaction(event.data as PaddleTransaction);
    }
    await this.prisma.raw.billingWebhookEvent.create({ data: { id: event.event_id, type: event.event_type.slice(0, 64) } }).catch(() => {});
    return { ok: true };
  }

  private async findTenantId(customData: { tenantId?: string } | null | undefined, subscriptionId?: string | null, customerId?: string | null) {
    if (customData?.tenantId) {
      const t = await this.prisma.raw.tenant.findUnique({ where: { id: customData.tenantId }, select: { id: true } });
      if (t) return t.id;
    }
    const t = await this.prisma.raw.tenant.findFirst({
      where: {
        OR: [
          ...(subscriptionId ? [{ paddleSubscriptionId: subscriptionId }] : []),
          ...(customerId ? [{ paddleCustomerId: customerId }] : []),
        ],
      },
      select: { id: true },
    });
    return t?.id ?? null;
  }

  private async applySubscription(sub: PaddleSubscription): Promise<void> {
    const tenantId = await this.findTenantId(sub.custom_data, sub.id, sub.customer_id);
    if (!tenantId) {
      this.logger.warn(`Paddle subscription ${sub.id} has no matching workspace`);
      return;
    }
    const priceId = sub.items?.[0]?.price?.id;
    const plan = priceId
      ? await this.prisma.raw.plan.findFirst({ where: { OR: [{ paddlePriceIdMonthly: priceId }, { paddlePriceIdYearly: priceId }] } })
      : null;
    const interval = sub.billing_cycle?.interval ?? sub.items?.[0]?.price?.billing_cycle?.interval ?? null;
    const live = ['active', 'trialing', 'past_due'].includes(sub.status);
    await this.prisma.raw.tenant.update({
      where: { id: tenantId },
      data: {
        paddleCustomerId: sub.customer_id,
        paddleSubscriptionId: sub.id,
        subscriptionStatus: sub.status.slice(0, 20),
        billingInterval: interval ? interval.slice(0, 10) : null,
        cancelAtPeriodEnd: sub.scheduled_change?.action === 'cancel',
        currentPeriodStart: sub.current_billing_period?.starts_at ? new Date(sub.current_billing_period.starts_at) : null,
        currentPeriodEnd: sub.current_billing_period?.ends_at ? new Date(sub.current_billing_period.ends_at) : null,
        ...(plan ? { planId: plan.id } : {}),
        ...(live ? { status: 'ACTIVE' as const } : {}),
      },
    });
  }

  private async recordTransaction(tx: PaddleTransaction): Promise<void> {
    const tenantId = await this.findTenantId(tx.custom_data, tx.subscription_id, tx.customer_id);
    if (!tenantId) return;
    const amountCents = Number.parseInt(tx.details?.totals?.grand_total ?? '0', 10) || 0;
    const data = {
      tenantId,
      status: tx.status.slice(0, 20),
      amountCents,
      currency: (tx.currency_code ?? 'USD').slice(0, 3),
      invoiceNumber: tx.invoice_number?.slice(0, 64) ?? null,
      description: tx.items?.[0]?.price?.description?.slice(0, 200) ?? null,
      billedAt: new Date(tx.billed_at ?? tx.created_at ?? Date.now()),
    };
    await this.prisma.raw.billingTransaction.upsert({
      where: { paddleTransactionId: tx.id },
      create: { paddleTransactionId: tx.id, ...data },
      update: data,
    });
    if (tx.customer_id) {
      await this.prisma.raw.tenant.update({ where: { id: tenantId }, data: { paddleCustomerId: tx.customer_id } }).catch(() => {});
    }
  }
}
