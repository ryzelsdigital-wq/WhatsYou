import { randomUUID } from 'node:crypto';
import { BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  buildWebhookRequest,
  callWebhook,
  continueAfterWebhook,
  continueFlow,
  ObjectStorageService,
  startFlow,
  type FlowContext,
  type FlowStepResult,
} from '@replymate/core';
import { Prisma, requireTenantId } from '@replymate/database';
import { z } from 'zod';
import {
  flowGraphSchema,
  flowTriggerSchema,
  resolveFlowTriggers,
  starterFlowGraph,
  type CreateFlowInput,
  type FlowDto,
  type FlowFolderDto,
  type FlowGraph,
  type FlowMedia,
  type FlowMetricsDto,
  type FlowNodeStatsDto,
  type FlowSummaryDto,
  type FlowTriggerDef,
  type SaveFlowInput,
  type SimulatedMessageDto,
  type SimulateFlowInput,
  type SimulateFlowResultDto,
  type TestWebhookInput,
  type TestWebhookResultDto,
} from '@replymate/shared';
import { getApiEnv } from '../../config/env.schema';
import { PrismaService } from '../../prisma/prisma.module';

const MAX_FLOWS = 100;
const MAX_FOLDERS = 30;
/** Flows in Trash longer than this are deleted for good. */
const TRASH_DAYS = 30;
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
  triggers: unknown;
  runsCount: number;
  graph: unknown;
  draftGraph: unknown;
  folderId: string | null;
  publishedAt: Date | null;
  deletedAt: Date | null;
  updatedAt: Date;
};

const draftSchema = z.object({ graph: flowGraphSchema, triggers: z.array(flowTriggerSchema) });
type Draft = z.infer<typeof draftSchema>;

export interface ListFlowsQuery {
  search?: string;
  folderId?: string;
  trash?: boolean;
  state?: 'live' | 'off';
  trigger?: 'NEW_CUSTOMER' | 'KEYWORD' | 'GENERAL' | 'NONE';
}

function readDraft(raw: unknown): Draft | null {
  const d = draftSchema.safeParse(raw);
  return d.success ? d.data : null;
}

/** Share of menu sends where the customer picked an option; null when the flow has no menus. */
function clickRate(graph: FlowGraph | null, stats: Array<{ nodeId: string; handle: string; count: number }>): number | null {
  if (!graph) return null;
  const menus = new Set(graph.nodes.filter((n) => n.type === 'menu').map((n) => n.id));
  if (menus.size === 0) return null;
  let shown = 0;
  let picked = 0;
  for (const s of stats) {
    if (!menus.has(s.nodeId)) continue;
    if (s.handle === '') shown += s.count;
    else picked += s.count;
  }
  return shown > 0 ? Math.min(1, picked / shown) : null;
}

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

  private toSummary(row: FlowRow, stats: Array<{ nodeId: string; handle: string; count: number }> = []): FlowSummaryDto {
    const draft = readDraft(row.draftGraph);
    const published = flowGraphSchema.safeParse(row.graph);
    const shown = draft?.graph ?? (published.success ? published.data : null);
    return {
      id: row.id,
      name: row.name,
      enabled: row.enabled,
      triggers: draft?.triggers ?? resolveFlowTriggers(row),
      folderId: row.folderId,
      runsCount: row.runsCount,
      clickRate: clickRate(published.success ? published.data : null, stats),
      stepsCount: shown ? shown.nodes.filter((n) => n.type !== 'start' && n.type !== 'comment').length : 0,
      hasDraft: !!draft,
      publishedAt: row.publishedAt?.toISOString() ?? null,
      deletedAt: row.deletedAt?.toISOString() ?? null,
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private toDto(row: FlowRow): FlowDto {
    const draft = readDraft(row.draftGraph);
    const published = flowGraphSchema.safeParse(row.graph);
    const graph = draft?.graph ?? (published.success ? published.data : null);
    if (!graph) throw new BadRequestException('This flow could not be read. Please recreate it.');
    return { ...this.toSummary(row), graph };
  }

  private async findOwn(id: string, opts: { includeTrash?: boolean } = {}): Promise<FlowRow> {
    const row = await this.prisma.scoped.flow.findFirst({ where: { id, ...(opts.includeTrash ? {} : { deletedAt: null }) } });
    if (!row) throw new NotFoundException('Flow not found.');
    return row as FlowRow;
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

  /** "Start another flow" steps must point to this business's own flows. */
  private async assertOwnJumps(graph: FlowGraph, selfId: string): Promise<void> {
    const ids = [...new Set(graph.nodes.flatMap((n) => (n.type === 'startFlow' && n.data.flowId ? [n.data.flowId] : [])))];
    if (ids.includes(selfId)) throw new BadRequestException('A flow can’t start itself.');
    if (ids.length === 0) return;
    const found = await this.prisma.scoped.flow.count({ where: { id: { in: ids }, deletedAt: null } });
    if (found !== ids.length) throw new BadRequestException('A “Start another flow” step points to a flow that no longer exists.');
  }

  /** Only one live flow can greet new customers, and only one can answer general messages. */
  private async ensureSingleWelcome(triggers: FlowTriggerDef[], enabled: boolean, exceptId: string): Promise<void> {
    const unique = (['NEW_CUSTOMER', 'GENERAL'] as const).filter((type) => triggers.some((t) => t.type === type));
    if (!enabled || unique.length === 0) return;
    const others = await this.prisma.scoped.flow.findMany({
      where: { enabled: true, deletedAt: null, id: { not: exceptId } },
      select: { id: true, trigger: true, keywords: true, triggers: true },
    });
    const clash = others
      .filter((o) => resolveFlowTriggers(o).some((t) => (unique as readonly string[]).includes(t.type)))
      .map((o) => o.id);
    if (clash.length) await this.prisma.scoped.flow.updateMany({ where: { id: { in: clash } }, data: { enabled: false } });
  }

  private async cancelRuns(flowId: string): Promise<void> {
    await this.prisma.scoped.flowRun.updateMany({
      where: { flowId, status: { in: ['AWAITING', 'WAITING'] } },
      data: { status: 'CANCELLED', resumeAt: null },
    });
  }

  // ---------------------------------------------------------------------------
  // Flows
  // ---------------------------------------------------------------------------

  async list(query: ListFlowsQuery = {}): Promise<FlowSummaryDto[]> {
    await this.purgeOldTrash();
    const rows = (await this.prisma.scoped.flow.findMany({
      where: {
        deletedAt: query.trash ? { not: null } : null,
        ...(query.folderId ? { folderId: query.folderId } : {}),
        ...(query.state === 'live' ? { enabled: true } : query.state === 'off' ? { enabled: false } : {}),
        ...(query.search ? { name: { contains: query.search } } : {}),
      },
      orderBy: { updatedAt: 'desc' },
    })) as FlowRow[];
    const stats = rows.length
      ? await this.prisma.scoped.flowNodeStat.findMany({
          where: { flowId: { in: rows.map((r) => r.id) } },
          select: { flowId: true, nodeId: true, handle: true, count: true },
        })
      : [];
    return rows
      .map((r) => this.toSummary(r, stats.filter((s) => s.flowId === r.id)))
      .filter((f) => {
        if (!query.trigger) return true;
        if (query.trigger === 'NONE') return f.triggers.length === 0;
        return f.triggers.some((t) => t.type === query.trigger);
      });
  }

  async get(id: string): Promise<FlowDto> {
    return this.toDto(await this.findOwn(id, { includeTrash: true }));
  }

  async create(input: CreateFlowInput): Promise<FlowDto> {
    const tenantId = requireTenantId();
    const count = await this.prisma.scoped.flow.count({ where: { deletedAt: null } });
    if (count >= MAX_FLOWS) throw new ForbiddenException(`You can have up to ${MAX_FLOWS} flows.`);
    if (input.folderId) await this.findFolder(input.folderId);
    const graph: FlowGraph = input.starter
      ? starterFlowGraph()
      : { nodes: [{ id: 'start', type: 'start', position: { x: 0, y: 120 }, data: {} }], edges: [] };
    const triggers: FlowTriggerDef[] = input.starter ? [{ id: 't1', type: 'KEYWORD', keywords: 'menu', match: 'exact' }] : [];
    const row = await this.prisma.scoped.flow.create({
      data: {
        tenantId,
        name: input.name,
        enabled: false,
        trigger: 'KEYWORD',
        keywords: null,
        triggers,
        graph,
        draftGraph: { graph, triggers },
        folderId: input.folderId ?? null,
      },
    });
    return this.toDto(row as FlowRow);
  }

  /** Saves edits as a draft. Customers keep getting the published version until Publish. */
  async saveDraft(id: string, input: SaveFlowInput): Promise<FlowDto> {
    const tenantId = requireTenantId();
    await this.findOwn(id);
    this.assertOwnMedia(tenantId, input.graph);
    await this.assertOwnJumps(input.graph, id);
    if (input.folderId) await this.findFolder(input.folderId);
    const row = await this.prisma.scoped.flow.update({
      where: { id },
      data: {
        name: input.name,
        draftGraph: { graph: input.graph, triggers: input.triggers },
        ...(input.folderId !== undefined ? { folderId: input.folderId } : {}),
      },
    });
    return this.toDto(row as FlowRow);
  }

  /** Makes the draft live. */
  async publish(id: string): Promise<FlowDto> {
    const tenantId = requireTenantId();
    const row = await this.findOwn(id);
    const draft = readDraft(row.draftGraph);
    if (!draft) return this.toDto(row);
    this.assertOwnMedia(tenantId, draft.graph);
    await this.assertOwnJumps(draft.graph, id);
    await this.ensureSingleWelcome(draft.triggers, true, id);
    const updated = await this.prisma.scoped.flow.update({
      where: { id },
      data: {
        graph: draft.graph,
        triggers: draft.triggers,
        draftGraph: Prisma.DbNull,
        publishedAt: new Date(),
        enabled: true,
      },
    });
    // Customers mid-way through the old version restart cleanly next time
    await this.cancelRuns(id);
    return this.toDto(updated as FlowRow);
  }

  async discardDraft(id: string): Promise<FlowDto> {
    const row = await this.findOwn(id);
    if (!row.publishedAt) throw new BadRequestException('This flow hasn’t been published yet, so there’s nothing to go back to.');
    const updated = await this.prisma.scoped.flow.update({ where: { id }, data: { draftGraph: Prisma.DbNull } });
    return this.toDto(updated as FlowRow);
  }

  async setEnabled(id: string, enabled: boolean): Promise<FlowSummaryDto> {
    const row = await this.findOwn(id);
    // Flows made before drafts existed have no draft and count as published
    if (enabled && !row.publishedAt && readDraft(row.draftGraph)) throw new BadRequestException('Publish this flow first.');
    await this.ensureSingleWelcome(resolveFlowTriggers(row), enabled, id);
    const updated = await this.prisma.scoped.flow.update({ where: { id }, data: { enabled } });
    if (!enabled) await this.cancelRuns(id);
    return this.toSummary(updated as FlowRow);
  }

  async rename(id: string, name: string): Promise<FlowSummaryDto> {
    await this.findOwn(id);
    return this.toSummary((await this.prisma.scoped.flow.update({ where: { id }, data: { name } })) as FlowRow);
  }

  async duplicate(id: string): Promise<FlowDto> {
    const tenantId = requireTenantId();
    const row = await this.findOwn(id);
    const count = await this.prisma.scoped.flow.count({ where: { deletedAt: null } });
    if (count >= MAX_FLOWS) throw new ForbiddenException(`You can have up to ${MAX_FLOWS} flows.`);
    const dto = this.toDto(row);
    const copy = await this.prisma.scoped.flow.create({
      data: {
        tenantId,
        name: `${row.name} copy`.slice(0, 120),
        enabled: false,
        trigger: 'KEYWORD',
        triggers: dto.triggers,
        graph: dto.graph,
        draftGraph: { graph: dto.graph, triggers: dto.triggers },
        folderId: row.folderId,
      },
    });
    return this.toDto(copy as FlowRow);
  }

  async move(id: string, folderId: string | null): Promise<FlowSummaryDto> {
    await this.findOwn(id);
    if (folderId) await this.findFolder(folderId);
    return this.toSummary((await this.prisma.scoped.flow.update({ where: { id }, data: { folderId } })) as FlowRow);
  }

  /** Moves a flow to Trash. It stops right away and can be restored for 30 days. */
  async trash(id: string): Promise<{ trashed: true }> {
    await this.findOwn(id);
    await this.prisma.scoped.flow.update({ where: { id }, data: { deletedAt: new Date(), enabled: false } });
    await this.cancelRuns(id);
    return { trashed: true };
  }

  async restore(id: string): Promise<FlowSummaryDto> {
    const row = await this.findOwn(id, { includeTrash: true });
    if (!row.deletedAt) return this.toSummary(row);
    return this.toSummary((await this.prisma.scoped.flow.update({ where: { id }, data: { deletedAt: null } })) as FlowRow);
  }

  /** Deletes a flow from Trash for good, with its stats and unused files. */
  async purge(id: string): Promise<{ deleted: true }> {
    const tenantId = requireTenantId();
    const row = await this.findOwn(id, { includeTrash: true });
    if (!row.deletedAt) throw new BadRequestException('Move the flow to Trash first.');
    await this.prisma.scoped.flow.delete({ where: { id } });

    const keys = new Set<string>();
    for (const g of [row.graph, readDraft(row.draftGraph)?.graph]) {
      const parsed = flowGraphSchema.safeParse(g);
      if (!parsed.success) continue;
      for (const n of parsed.data.nodes) {
        if (n.type === 'message' && n.data.media?.storageKey.startsWith(this.mediaPrefix(tenantId))) keys.add(n.data.media.storageKey);
      }
    }
    if (keys.size) {
      const others = await this.prisma.scoped.flow.findMany({ select: { graph: true, draftGraph: true } });
      const stillUsed = JSON.stringify(others);
      for (const key of keys) if (!stillUsed.includes(key)) await this.storage.deleteObject(key).catch(() => {});
    }
    return { deleted: true };
  }

  async emptyTrash(): Promise<{ deleted: number }> {
    const rows = await this.prisma.scoped.flow.findMany({ where: { deletedAt: { not: null } }, select: { id: true } });
    for (const r of rows) await this.purge(r.id);
    return { deleted: rows.length };
  }

  private async purgeOldTrash(): Promise<void> {
    const old = await this.prisma.scoped.flow.findMany({
      where: { deletedAt: { lt: new Date(Date.now() - TRASH_DAYS * 86_400_000) } },
      select: { id: true },
    });
    for (const r of old) await this.purge(r.id).catch(() => {});
  }

  /** Runs, people reached, how runs ended, and per-step counts. Counts only. */
  async metrics(id: string): Promise<FlowMetricsDto> {
    const row = await this.findOwn(id, { includeTrash: true });
    const [contacts, byStatus, stats] = await Promise.all([
      this.prisma.scoped.flowRun.groupBy({ by: ['conversationId'], where: { flowId: id } }),
      this.prisma.scoped.flowRun.groupBy({ by: ['status'], where: { flowId: id }, _count: { _all: true } }),
      this.prisma.scoped.flowNodeStat.findMany({ where: { flowId: id }, select: { nodeId: true, handle: true, count: true } }),
    ]);
    const status = (s: string) => byStatus.find((b) => b.status === s)?._count._all ?? 0;
    const nodes: Record<string, FlowNodeStatsDto> = {};
    for (const s of stats) {
      const entry = (nodes[s.nodeId] ??= { count: 0, handles: {} });
      if (s.handle === '') entry.count += s.count;
      else entry.handles[s.handle] = (entry.handles[s.handle] ?? 0) + s.count;
    }
    return {
      runs: row.runsCount,
      uniqueContacts: contacts.length,
      finished: status('DONE'),
      handedToTeam: status('HANDOFF'),
      inProgress: status('AWAITING') + status('WAITING'),
      nodes,
    };
  }

  /**
   * Preview: runs the flow on sample data without sending, saving or calling anything,
   * and describes what would happen.
   */
  async simulate(input: SimulateFlowInput): Promise<SimulateFlowResultDto> {
    const tenantId = requireTenantId();
    const flowNames = new Map(
      (await this.prisma.scoped.flow.findMany({ where: { deletedAt: null }, select: { id: true, name: true } })).map((f) => [f.id, f.name]),
    );
    const graph = input.graph;
    const st = input.state;
    const ctx: FlowContext = {
      lead: { ...(st?.lead ?? {}) },
      tags: [...(st?.tags ?? [])],
      vars: { ...(st?.vars ?? {}) },
      phone: '923001234567',
    };
    const messages: SimulatedMessageDto[] = [];
    const sys = (text: string) => messages.push({ from: 'system', text });

    let result: FlowStepResult;
    if (!st || st.status === 'DONE' || st.status === 'HANDOFF') {
      result = startFlow(graph, ctx);
    } else {
      result = continueFlow(graph, { status: st.status, currentNodeId: st.currentNodeId }, input.input ?? null, ctx);
      if (result.unmatched) {
        sys('Not a menu choice: your assistant answers this message, then the menu is shown again.');
        messages.push({ from: 'bot', text: result.unmatched.reprompt });
      }
    }

    for (let guard = 0; guard < 20; guard++) {
      for (const a of result.actions) {
        if (a.type === 'send') messages.push({ from: 'bot', text: a.text, ...(a.media ? { fileName: a.media.fileName } : {}) });
        else if (a.type === 'tag') sys(`Tag added: ${a.tag}`);
        else if (a.type === 'untag') sys(`Tag removed: ${a.tag}`);
        else if (a.type === 'saveLead') sys(`Saved ${a.field}: ${a.value}`);
        else if (a.type === 'setStage') sys(`Stage set to ${a.stage.toLowerCase().replace('_', ' ')}`);
        else if (a.type === 'notify') sys(`Your team is alerted: “${a.text}”`);
        else if (a.type === 'handoff') {
          if (a.text) messages.push({ from: 'bot', text: a.text });
          sys('The chat is passed to your team. The assistant stops replying.');
        }
      }
      if (result.pendingWebhook) {
        const node = graph.nodes.find((n) => n.id === result.pendingWebhook!.nodeId);
        if (node?.type === 'webhook') {
          let host = node.data.url;
          try {
            host = new URL(node.data.url).host;
          } catch {
            // keep as typed
          }
          sys(`Webhook to ${host || 'your address'} (not sent in preview). Continuing as “Sent”.`);
        }
        result = continueAfterWebhook(graph, result.pendingWebhook.nodeId, true, ctx);
        continue;
      }
      if (result.status === 'WAITING') {
        const node = graph.nodes.find((n) => n.id === result.currentNodeId);
        if (node?.type === 'wait') sys(`Waits ${node.data.amount} ${node.data.unit} (skipped in preview).`);
        result = continueFlow(graph, { status: 'WAITING', currentNodeId: result.currentNodeId }, null, ctx);
        continue;
      }
      break;
    }
    if (result.jumpToFlow) sys(`Continues in the flow “${flowNames.get(result.jumpToFlow) ?? 'another flow'}”.`);
    else if (result.status === 'DONE' && result.handToAi) sys('The flow ends. Your assistant answers from here.');

    void tenantId;
    const ended = result.status === 'DONE' || result.status === 'HANDOFF';
    return {
      messages,
      ended,
      state: {
        status: result.status === 'CANCELLED' ? 'DONE' : result.status,
        currentNodeId: result.currentNodeId,
        vars: result.vars,
        lead: Object.fromEntries(Object.entries(ctx.lead).map(([k, v]) => [k, v ?? null])),
        tags: ctx.tags,
      },
    };
  }

  // ---------------------------------------------------------------------------
  // Folders
  // ---------------------------------------------------------------------------

  private async findFolder(id: string) {
    const f = await this.prisma.scoped.flowFolder.findFirst({ where: { id } });
    if (!f) throw new NotFoundException('Folder not found.');
    return f;
  }

  async listFolders(): Promise<FlowFolderDto[]> {
    const [folders, counts] = await Promise.all([
      this.prisma.scoped.flowFolder.findMany({ orderBy: { name: 'asc' } }),
      this.prisma.scoped.flow.groupBy({ by: ['folderId'], where: { deletedAt: null }, _count: { _all: true } }),
    ]);
    return folders.map((f) => ({ id: f.id, name: f.name, flowsCount: counts.find((c) => c.folderId === f.id)?._count._all ?? 0 }));
  }

  async createFolder(name: string): Promise<FlowFolderDto> {
    const tenantId = requireTenantId();
    if ((await this.prisma.scoped.flowFolder.count({})) >= MAX_FOLDERS) throw new ForbiddenException(`You can have up to ${MAX_FOLDERS} folders.`);
    const f = await this.prisma.scoped.flowFolder.create({ data: { tenantId, name } });
    return { id: f.id, name: f.name, flowsCount: 0 };
  }

  async renameFolder(id: string, name: string): Promise<FlowFolderDto> {
    await this.findFolder(id);
    const f = await this.prisma.scoped.flowFolder.update({ where: { id }, data: { name } });
    return { id: f.id, name: f.name, flowsCount: 0 };
  }

  /** Deletes a folder; its flows move out of it and are kept. */
  async deleteFolder(id: string): Promise<{ deleted: true }> {
    await this.findFolder(id);
    await this.prisma.scoped.flow.updateMany({ where: { folderId: id }, data: { folderId: null } });
    await this.prisma.scoped.flowFolder.delete({ where: { id } });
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
