import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
} from '@nestjs/common';
import { requireTenantId } from '@replymate/database';
import type {
  SendWhatsAppMessageInput,
  WhatsAppSessionDto,
} from '@replymate/shared';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { PrismaService } from '../../prisma/prisma.module';
import { QueuesService } from '../../queues/queues.module';
import { UsageService } from '../usage/usage.service';

@Injectable()
export class WhatsAppService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(QueuesService) private readonly queues: QueuesService,
    @Inject(UsageService) private readonly usageService: UsageService,
  ) {}

  async getSessionStatus(): Promise<WhatsAppSessionDto> {
    const tenantId = requireTenantId();
    const dateKey = new Date().toISOString().slice(0, 10);

    const [session, usageSummary, recentContacts] = await Promise.all([
      this.prisma.scoped.whatsAppSession.findUnique({
        where: { tenantId },
      }),
      this.usageService.getTenantUsageSummary(tenantId),
      this.prisma.scoped.whatsAppContact.findMany({
        orderBy: { lastInboundAt: 'desc' },
        take: 20,
        select: {
          remoteJid: true,
          phoneNumber: true,
          pushName: true,
          lastInboundAt: true,
        },
      }),
    ]);

    let dailySendCount = 0;
    if (session?.phoneNumber) {
      const quotaRow = await this.prisma.scoped.whatsAppDailyQuota.findUnique({
        where: {
          tenantId_phoneNumber_dateKey: {
            tenantId,
            phoneNumber: session.phoneNumber,
            dateKey,
          },
        },
      });
      dailySendCount = quotaRow?.sentCount ?? 0;
    }

    const qrStillValid =
      session?.status === 'QR_PENDING' &&
      Boolean(session.qrCode) &&
      (!session.qrExpiresAt || session.qrExpiresAt.getTime() > Date.now());
    const effectiveStatus =
      session?.status === 'QR_PENDING' && !qrStillValid
        ? 'DISCONNECTED'
        : (session?.status ?? 'DISCONNECTED');

    return {
      status: effectiveStatus,
      phoneNumber: session?.phoneNumber ?? null,
      jid: session?.jid ?? null,
      pushName: session?.pushName ?? null,
      qrCode: qrStillValid ? session?.qrCode ?? null : null,
      qrExpiresAt:
        qrStillValid && session?.qrExpiresAt ? session.qrExpiresAt.toISOString() : null,
      lastConnectedAt: session?.lastConnectedAt ? session.lastConnectedAt.toISOString() : null,
      lastDisconnectedAt: session?.lastDisconnectedAt
        ? session.lastDisconnectedAt.toISOString()
        : null,
      disconnectReason:
        session?.status === 'QR_PENDING' && !qrStillValid
          ? (session.disconnectReason ?? 'qr_expired')
          : (session?.disconnectReason ?? null),
      dailySendCount,
      dailySendCap: usageSummary.limits.dailySendCapPerNumber,
      recentContacts: recentContacts.map((c) => ({
        remoteJid: c.remoteJid,
        phoneNumber: c.phoneNumber,
        pushName: c.pushName,
        lastInboundAt: c.lastInboundAt.toISOString(),
      })),
    };
  }

  async connect(actor: AuthenticatedUser): Promise<{ status: 'CONNECTING' }> {
    const tenantId = requireTenantId();
    const summary = await this.usageService.getTenantUsageSummary(tenantId);
    if (summary.limits.maxNumbers < 1) {
      throw new ForbiddenException('Your current plan does not permit connecting WhatsApp numbers.');
    }

    await this.prisma.scoped.whatsAppSession.upsert({
      where: { tenantId },
      create: {
        tenantId,
        status: 'CONNECTING',
        qrCode: null,
        qrExpiresAt: null,
        reconnectAttempts: 0,
        disconnectReason: null,
      },
      update: {
        status: 'CONNECTING',
        qrCode: null,
        qrExpiresAt: null,
        reconnectAttempts: 0,
        disconnectReason: null,
      },
    });

    await this.prisma.scoped.auditLog.create({
      data: {
        tenantId,
        actorUserId: actor.id,
        actorRole: actor.role,
        action: 'WHATSAPP_CONNECT_REQUESTED',
        resourceType: 'WhatsAppSession',
      },
    });

    await this.queues.enqueueWhatsAppControl({
      tenantId,
      action: 'CONNECT',
      requestedByUserId: actor.id,
    });

    return { status: 'CONNECTING' };
  }

  async logout(actor: AuthenticatedUser): Promise<{ status: 'LOGGED_OUT' }> {
    const tenantId = requireTenantId();

    await this.prisma.scoped.auditLog.create({
      data: {
        tenantId,
        actorUserId: actor.id,
        actorRole: actor.role,
        action: 'WHATSAPP_LOGOUT_REQUESTED',
        resourceType: 'WhatsAppSession',
      },
    });

    await this.queues.enqueueWhatsAppControl({
      tenantId,
      action: 'LOGOUT',
      requestedByUserId: actor.id,
    });

    return { status: 'LOGGED_OUT' };
  }

  async sendReply(
    actor: AuthenticatedUser,
    input: SendWhatsAppMessageInput,
  ): Promise<{ queued: true }> {
    const tenantId = requireTenantId();
    const session = await this.prisma.scoped.whatsAppSession.findUnique({
      where: { tenantId },
    });

    if (!session || session.status !== 'CONNECTED' || !session.phoneNumber) {
      throw new BadRequestException('WhatsApp must be CONNECTED before sending messages.');
    }

    // Anti-ban safeguard: block cold outreach to contacts who have never messaged first
    const contact = await this.prisma.scoped.whatsAppContact.findUnique({
      where: {
        tenantId_remoteJid: {
          tenantId,
          remoteJid: input.remoteJid,
        },
      },
    });
    if (!contact) {
      throw new ForbiddenException(
        'Anti-ban policy: you can only message contacts who have messaged your WhatsApp number first.',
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

    await this.queues.enqueueOutgoingMessage({
      tenantId,
      remoteJid: input.remoteJid,
      text: input.text,
      isOwnerSystemAlert: false,
      correlationId: `manual-${actor.id}-${Date.now()}`,
    });

    return { queued: true };
  }
}
