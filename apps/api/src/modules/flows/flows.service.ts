import { randomUUID } from 'node:crypto';
import { BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { buildWebhookRequest, callWebhook, ObjectStorageService } from '@replymate/core';
import { requireTenantId } from '@replymate/database';
import {
  flowGraphSchema,
  type FlowDto,
  type FlowGraph,
  type FlowMedia,
  type FlowSummaryDto,
  type FlowTrigger,
  type SaveFlowInput,
  type TestWebhookInput,
  type TestWebhookResultDto,
} from '@replymate/shared';
import { getApiEnv } from '../../config/env.schema';
import { PrismaService } from '../../prisma/prisma.module';

const MAX_FLOWS = 50;
/** WhatsApp's own limit for images and videos; documents are kept to the same size. */
const MAX_MEDIA_BYTES = 16 * 1024 * 1024;
const ALLOWED_MEDIA = new Map<string, string>([
  ['image/jpeg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
  ['video/mp4', 'mp4'],
  ['application/pdf', 'pdf'],
  ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'docx'],
  ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'xlsx'],
  ['application/msword', 'doc'],
  ['application/vnd.ms-excel', 'xls'],
]);

type FlowRow = {
  id: string;
  name: string;
  enabled: boolean;
  trigger: string;
  keywords: string | null;
  runsCount: number;
  graph: unknown;
  updatedAt: Date;
};

@Injectable()
export class FlowsService {
  private readonly storage: ObjectStorageService;

  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {
    const env = getApiEnv();
    this.storage = new ObjectStorageService({
      accountId: env.R2_ACCOUNT_ID,
      endpoint: env.R2_ENDPOINT,
      accessKeyId: env.R2_ACCESS_KEY_ID,
      secretAccessKey: env.R2_SECRET_ACCESS_KEY,
      bucketName: env.R2_BUCKET_NAME,
      nodeEnv: env.NODE_ENV,
    });
  }

  private mediaPrefix(tenantId: string): string {
    return `tenants/${tenantId}/flows/`;
  }

  private toSummary(row: FlowRow): FlowSummaryDto {
    const graph = flowGraphSchema.safeParse(row.graph);
    return {
      id: row.id,
      name: row.name,
      enabled: row.enabled,
      trigger: (row.trigger === 'NEW_CUSTOMER' ? 'NEW_CUSTOMER' : 'KEYWORD') as FlowTrigger,
      keywords: row.keywords,
      runsCount: row.runsCount,
      stepsCount: graph.success ? graph.data.nodes.filter((n) => n.type !== 'start').length : 0,
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private toDto(row: FlowRow): FlowDto {
    const graph = flowGraphSchema.safeParse(row.graph);
    if (!graph.success) throw new BadRequestException('This flow could not be read. Please recreate it.');
    return { ...this.toSummary(row), graph: graph.data };
  }

  /** Files in a flow must have been uploaded by this business. */
  private assertOwnMedia(tenantId: string, graph: FlowGraph): void {
    const prefix = this.mediaPrefix(tenantId);
    for (const node of graph.nodes) {
      if (node.type === 'message' && node.data.media && !node.data.media.storageKey.startsWith(prefix)) {
        throw new BadRequestException('A file in this flow is not available. Please upload it again.');
      }
    }
  }

  /** Only one welcome flow can be on, so new customers get one greeting. */
  private async ensureSingleWelcome(trigger: string, enabled: boolean, exceptId?: string): Promise<void> {
    if (trigger !== 'NEW_CUSTOMER' || !enabled) return;
    await this.prisma.scoped.flow.updateMany({
      where: { trigger: 'NEW_CUSTOMER', enabled: true, ...(exceptId ? { id: { not: exceptId } } : {}) },
      data: { enabled: false },
    });
  }

  async list(): Promise<FlowSummaryDto[]> {
    const rows = await this.prisma.scoped.flow.findMany({ orderBy: { updatedAt: 'desc' } });
    return rows.map((r) => this.toSummary(r));
  }

  async get(id: string): Promise<FlowDto> {
    const row = await this.prisma.scoped.flow.findFirst({ where: { id } });
    if (!row) throw new NotFoundException('Flow not found.');
    return this.toDto(row);
  }

  async create(input: SaveFlowInput): Promise<FlowDto> {
    const tenantId = requireTenantId();
    const count = await this.prisma.scoped.flow.count({});
    if (count >= MAX_FLOWS) throw new ForbiddenException(`You can have up to ${MAX_FLOWS} flows.`);
    this.assertOwnMedia(tenantId, input.graph);
    await this.ensureSingleWelcome(input.trigger, input.enabled);
    const row = await this.prisma.scoped.flow.create({
      data: {
        tenantId,
        name: input.name,
        enabled: input.enabled,
        trigger: input.trigger,
        keywords: input.keywords?.trim() || null,
        graph: input.graph,
      },
    });
    return this.toDto(row);
  }

  async update(id: string, input: SaveFlowInput): Promise<FlowDto> {
    const tenantId = requireTenantId();
    const existing = await this.prisma.scoped.flow.findFirst({ where: { id }, select: { id: true } });
    if (!existing) throw new NotFoundException('Flow not found.');
    this.assertOwnMedia(tenantId, input.graph);
    await this.ensureSingleWelcome(input.trigger, input.enabled, id);
    const row = await this.prisma.scoped.flow.update({
      where: { id },
      data: {
        name: input.name,
        enabled: input.enabled,
        trigger: input.trigger,
        keywords: input.keywords?.trim() || null,
        graph: input.graph,
      },
    });
    // Customers mid-way through an older version restart cleanly next time
    await this.prisma.scoped.flowRun.updateMany({
      where: { flowId: id, status: { in: ['AWAITING', 'WAITING'] } },
      data: { status: 'CANCELLED', resumeAt: null },
    });
    return this.toDto(row);
  }

  async setEnabled(id: string, enabled: boolean): Promise<FlowSummaryDto> {
    const existing = await this.prisma.scoped.flow.findFirst({ where: { id }, select: { id: true, trigger: true } });
    if (!existing) throw new NotFoundException('Flow not found.');
    await this.ensureSingleWelcome(existing.trigger, enabled, id);
    const row = await this.prisma.scoped.flow.update({ where: { id }, data: { enabled } });
    if (!enabled) {
      await this.prisma.scoped.flowRun.updateMany({
        where: { flowId: id, status: { in: ['AWAITING', 'WAITING'] } },
        data: { status: 'CANCELLED', resumeAt: null },
      });
    }
    return this.toSummary(row);
  }

  async remove(id: string): Promise<{ deleted: true }> {
    const tenantId = requireTenantId();
    const row = await this.prisma.scoped.flow.findFirst({ where: { id } });
    if (!row) throw new NotFoundException('Flow not found.');
    await this.prisma.scoped.flow.delete({ where: { id } });

    // Remove uploaded files no other flow uses
    const parsed = flowGraphSchema.safeParse(row.graph);
    if (parsed.success) {
      const others = await this.prisma.scoped.flow.findMany({ select: { graph: true } });
      const stillUsed = JSON.stringify(others.map((o) => o.graph));
      for (const node of parsed.data.nodes) {
        const key = node.type === 'message' ? node.data.media?.storageKey : undefined;
        if (key && key.startsWith(this.mediaPrefix(tenantId)) && !stillUsed.includes(key)) {
          await this.storage.deleteObject(key).catch(() => {});
        }
      }
    }
    return { deleted: true };
  }

  async uploadMedia(
    file: { originalname: string; mimetype: string; size: number; buffer: Buffer } | undefined,
  ): Promise<FlowMedia> {
    const tenantId = requireTenantId();
    if (!file) throw new BadRequestException('Please choose a file.');
    const ext = ALLOWED_MEDIA.get(file.mimetype);
    if (!ext) throw new BadRequestException('Use an image (JPG, PNG, WebP), MP4 video, PDF, Word or Excel file.');
    if (file.size > MAX_MEDIA_BYTES) throw new BadRequestException('Files must be 16 MB or smaller.');

    const fileName = file.originalname.replace(/[\\/:*?"<>|\r\n]+/g, '_').slice(0, 150) || `file.${ext}`;
    const storageKey = `${this.mediaPrefix(tenantId)}${randomUUID()}.${ext}`;
    await this.storage.uploadBuffer({ key: storageKey, body: file.buffer, contentType: file.mimetype });
    return { storageKey, mimeType: file.mimetype, fileName };
  }

  async getMedia(key: string): Promise<{ buffer: Buffer; contentType: string }> {
    const tenantId = requireTenantId();
    if (!key || !key.startsWith(this.mediaPrefix(tenantId)) || key.includes('..')) {
      throw new NotFoundException('File not found.');
    }
    const ext = key.split('.').pop() ?? '';
    const contentType = [...ALLOWED_MEDIA.entries()].find(([, e]) => e === ext)?.[0] ?? 'application/octet-stream';
    try {
      return { buffer: await this.storage.downloadBuffer(key), contentType };
    } catch {
      throw new NotFoundException('File not found.');
    }
  }

  /** Sends one request with sample data so the owner can check their webhook. Nothing is stored. */
  async testWebhook(input: TestWebhookInput): Promise<TestWebhookResultDto> {
    requireTenantId();
    if (!/^https:\/\//i.test(input.url)) {
      return { ok: false, status: null, message: 'Use an https:// address.', sent: {} };
    }
    // Fill every {{field}} the owner used with an example value
    const referenced = new Set<string>();
    for (const t of [input.url, ...input.body.map((b) => b.value), ...input.headers.map((h) => h.value)]) {
      for (const m of t.matchAll(/\{\{\s*([a-zA-Z][a-zA-Z0-9_]*)\s*\}\}/g)) referenced.add(m[1]!);
    }
    const vars: Record<string, string> = { test: 'true' };
    for (const key of referenced) vars[key] = `example ${key}`;
    const request = buildWebhookRequest(input, {
      lead: { name: 'Test Customer', city: 'Lahore' },
      tags: [],
      vars,
      phone: '923001234567',
    });
    const outcome = await callWebhook(request);
    const message = outcome.ok
      ? `It worked. Your webhook replied with ${outcome.status}.`
      : outcome.status
        ? `Your webhook replied with ${outcome.status}. The flow will take the "Failed" path.`
        : `Couldn't reach it: ${outcome.error ?? 'no response'}.`;
    return { ok: outcome.ok, status: outcome.status, message, sent: request.payload };
  }
}
