import { Controller, Get, Inject, NotFoundException, Param, Patch } from '@nestjs/common';
import { requireTenantId } from '@replymate/database';
import type { NotificationDto } from '@replymate/shared';
import { Roles } from '../../common/decorators/roles.decorator';
import { PrismaService } from '../../prisma/prisma.module';
import { UsageService } from '../usage/usage.service';

@Roles('CLIENT_OWNER', 'CLIENT_AGENT')
@Controller('tenant')
export class TenantController {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(UsageService) private readonly usageService: UsageService,
  ) {}

  @Get('usage')
  async getUsage() {
    const tenantId = requireTenantId();
    return this.usageService.getTenantUsageSummary(tenantId);
  }

  @Get('notifications')
  async listNotifications(): Promise<NotificationDto[]> {
    const rows = await this.prisma.scoped.notification.findMany({
      orderBy: { createdAt: 'desc' },
      take: 30,
      select: {
        id: true,
        type: true,
        title: true,
        body: true,
        isRead: true,
        readAt: true,
        createdAt: true,
      },
    });
    return rows.map((row) => ({
      id: row.id,
      type: row.type,
      title: row.title,
      body: row.body,
      isRead: row.isRead,
      readAt: row.readAt ? row.readAt.toISOString() : null,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  @Patch('notifications/:id/read')
  async markRead(@Param('id') id: string): Promise<NotificationDto> {
    const existing = await this.prisma.scoped.notification.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('Notification not found.');
    }
    const updated = await this.prisma.scoped.notification.update({
      where: { id },
      data: { isRead: true, readAt: new Date() },
      select: {
        id: true,
        type: true,
        title: true,
        body: true,
        isRead: true,
        readAt: true,
        createdAt: true,
      },
    });
    return {
      id: updated.id,
      type: updated.type,
      title: updated.title,
      body: updated.body,
      isRead: updated.isRead,
      readAt: updated.readAt ? updated.readAt.toISOString() : null,
      createdAt: updated.createdAt.toISOString(),
    };
  }
}
