import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { generateRandomToken, sha256Hex } from '@replymate/core';
import { requireTenantId } from '@replymate/database';
import type {
  InviteTeamMemberInput,
  TeamMemberDto,
  TeamSummaryDto,
  UpdateTeamMemberStatusInput,
} from '@replymate/shared';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { getApiEnv } from '../../config/env.schema';
import { PrismaService } from '../../prisma/prisma.module';
import { QueuesService } from '../../queues/queues.module';

const INVITE_TTL_HOURS = 48;

@Injectable()
export class TeamService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(QueuesService) private readonly queues: QueuesService,
  ) {}

  async listMembers(): Promise<TeamSummaryDto> {
    const tenantId = requireTenantId();
    const [tenant, members] = await Promise.all([
      this.prisma.raw.tenant.findUniqueOrThrow({
        where: { id: tenantId },
        include: { plan: { select: { maxTeamMembers: true } } },
      }),
      this.prisma.scoped.user.findMany({
        orderBy: [{ role: 'asc' }, { createdAt: 'asc' }],
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          status: true,
          lastLoginAt: true,
          createdAt: true,
        },
      }),
    ]);

    return {
      maxTeamMembers: tenant.plan.maxTeamMembers,
      members: members
        .filter((m) => m.role === 'CLIENT_OWNER' || m.role === 'CLIENT_AGENT')
        .map((m) => ({
          id: m.id,
          name: m.name,
          email: m.email,
          role: m.role as 'CLIENT_OWNER' | 'CLIENT_AGENT',
          status: m.status,
          lastLoginAt: m.lastLoginAt ? m.lastLoginAt.toISOString() : null,
          createdAt: m.createdAt.toISOString(),
        })),
    };
  }

  async inviteMember(
    actor: AuthenticatedUser,
    input: InviteTeamMemberInput,
  ): Promise<{ member: TeamMemberDto; inviteUrl: string }> {
    const tenantId = requireTenantId();
    const tenant = await this.prisma.raw.tenant.findUniqueOrThrow({
      where: { id: tenantId },
      include: { plan: { select: { maxTeamMembers: true } } },
    });

    const currentCount = await this.prisma.scoped.user.count({});
    if (currentCount >= tenant.plan.maxTeamMembers) {
      throw new ForbiddenException(
        `Team member limit reached (${currentCount}/${tenant.plan.maxTeamMembers}). Upgrade your plan to add more agents.`,
      );
    }

    const existingEmail = await this.prisma.raw.user.findUnique({
      where: { email: input.email.toLowerCase() },
      select: { id: true },
    });
    if (existingEmail) {
      throw new ConflictException('A user with this email already exists.');
    }

    const rawInviteToken = generateRandomToken(32);
    const expiresAt = new Date(Date.now() + INVITE_TTL_HOURS * 60 * 60 * 1000);

    const created = await this.prisma.raw.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          tenantId,
          name: input.name,
          email: input.email.toLowerCase(),
          role: 'CLIENT_AGENT',
          status: 'PENDING_INVITE',
        },
      });

      await tx.inviteToken.create({
        data: {
          userId: user.id,
          tenantId,
          tokenHash: sha256Hex(rawInviteToken),
          expiresAt,
        },
      });

      await tx.auditLog.create({
        data: {
          tenantId,
          actorUserId: actor.id,
          actorRole: actor.role,
          action: 'TEAM_MEMBER_INVITED',
          resourceType: 'User',
          resourceId: user.id,
        },
      });

      return user;
    });

    const env = getApiEnv();
    const inviteUrl = `${env.APP_URL}/accept-invite?token=${encodeURIComponent(rawInviteToken)}`;
    await this.queues.enqueueEmail({
      kind: 'SEND_INVITE',
      tenantId,
      toEmail: created.email,
      recipientName: created.name,
      businessName: tenant.businessName,
      inviteUrl,
      expiresHours: INVITE_TTL_HOURS,
    });

    return {
      member: {
        id: created.id,
        name: created.name,
        email: created.email,
        role: 'CLIENT_AGENT',
        status: created.status,
        lastLoginAt: null,
        createdAt: created.createdAt.toISOString(),
      },
      inviteUrl,
    };
  }

  async resendInvite(
    actor: AuthenticatedUser,
    memberId: string,
  ): Promise<{ inviteUrl: string }> {
    const tenantId = requireTenantId();
    const member = await this.prisma.scoped.user.findUnique({ where: { id: memberId } });
    if (!member) {
      throw new NotFoundException('Team member not found.');
    }
    if (member.status === 'ACTIVE') {
      throw new BadRequestException('Team member has already activated their account.');
    }

    const tenant = await this.prisma.raw.tenant.findUniqueOrThrow({
      where: { id: tenantId },
      select: { businessName: true },
    });

    const rawInviteToken = generateRandomToken(32);
    const expiresAt = new Date(Date.now() + INVITE_TTL_HOURS * 60 * 60 * 1000);

    await this.prisma.raw.$transaction([
      this.prisma.raw.inviteToken.updateMany({
        where: { userId: member.id, acceptedAt: null },
        data: { expiresAt: new Date() },
      }),
      this.prisma.raw.inviteToken.create({
        data: {
          userId: member.id,
          tenantId,
          tokenHash: sha256Hex(rawInviteToken),
          expiresAt,
        },
      }),
      this.prisma.raw.auditLog.create({
        data: {
          tenantId,
          actorUserId: actor.id,
          actorRole: actor.role,
          action: 'TEAM_INVITE_RESENT',
          resourceType: 'User',
          resourceId: member.id,
        },
      }),
    ]);

    const env = getApiEnv();
    const inviteUrl = `${env.APP_URL}/accept-invite?token=${encodeURIComponent(rawInviteToken)}`;
    await this.queues.enqueueEmail({
      kind: 'SEND_INVITE',
      tenantId,
      toEmail: member.email,
      recipientName: member.name,
      businessName: tenant.businessName,
      inviteUrl,
      expiresHours: INVITE_TTL_HOURS,
    });

    return { inviteUrl };
  }

  async updateMemberStatus(
    actor: AuthenticatedUser,
    memberId: string,
    input: UpdateTeamMemberStatusInput,
  ): Promise<TeamMemberDto> {
    const tenantId = requireTenantId();
    const member = await this.prisma.scoped.user.findUnique({ where: { id: memberId } });
    if (!member) {
      throw new NotFoundException('Team member not found.');
    }
    if (member.id === actor.id || member.role === 'CLIENT_OWNER') {
      throw new BadRequestException('Cannot suspend the workspace owner.');
    }

    const updated = await this.prisma.raw.$transaction(async (tx) => {
      const saved = await tx.user.update({
        where: { id: member.id },
        data: { status: input.status },
      });
      if (input.status === 'SUSPENDED') {
        await tx.refreshToken.updateMany({
          where: { userId: member.id, tenantId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }
      await tx.auditLog.create({
        data: {
          tenantId,
          actorUserId: actor.id,
          actorRole: actor.role,
          action: `TEAM_MEMBER_${input.status}`,
          resourceType: 'User',
          resourceId: member.id,
        },
      });
      return saved;
    });

    return {
      id: updated.id,
      name: updated.name,
      email: updated.email,
      role: 'CLIENT_AGENT',
      status: updated.status,
      lastLoginAt: updated.lastLoginAt ? updated.lastLoginAt.toISOString() : null,
      createdAt: updated.createdAt.toISOString(),
    };
  }

  async removeMember(actor: AuthenticatedUser, memberId: string): Promise<{ deleted: true }> {
    const tenantId = requireTenantId();
    const member = await this.prisma.scoped.user.findUnique({ where: { id: memberId } });
    if (!member) {
      throw new NotFoundException('Team member not found.');
    }
    if (member.id === actor.id || member.role === 'CLIENT_OWNER') {
      throw new BadRequestException('Cannot remove the workspace owner.');
    }

    await this.prisma.raw.$transaction([
      this.prisma.raw.user.deleteMany({ where: { id: member.id, tenantId } }),
      this.prisma.raw.auditLog.create({
        data: {
          tenantId,
          actorUserId: actor.id,
          actorRole: actor.role,
          action: 'TEAM_MEMBER_REMOVED',
          resourceType: 'User',
          resourceId: member.id,
        },
      }),
    ]);

    return { deleted: true };
  }
}
