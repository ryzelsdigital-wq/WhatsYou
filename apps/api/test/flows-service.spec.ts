import { describe, expect, it, vi } from 'vitest';
import { Prisma, runWithTenantContext } from '@replymate/database';
import { flowGraphSchema, starterFlowGraph } from '@replymate/shared';
import { resetApiEnvCacheForTests } from '../src/config/env.schema';
import { FlowsService } from '../src/modules/flows/flows.service';

function env() {
  resetApiEnvCacheForTests();
  process.env.DATABASE_URL = 'mysql://u:p@localhost:3306/db';
  process.env.REDIS_URL = 'redis://localhost:6379';
  process.env.JWT_ACCESS_SECRET = 'test-access-secret-1234567890';
  process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-1234567890';
  process.env.ENCRYPTION_MASTER_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
}

/** In-memory flows table behind the service's `prisma.scoped` client. */
function fakePrisma(rows: Array<Record<string, any>>) {
  const flow = {
    findFirst: vi.fn(async ({ where }: any) =>
      rows.find((r) => r.id === where.id && (where.deletedAt === undefined || (where.deletedAt === null ? !r.deletedAt : true))) ?? null,
    ),
    findMany: vi.fn(async () => rows),
    update: vi.fn(async ({ where, data }: any) => {
      const r = rows.find((x) => x.id === where.id)!;
      for (const [k, v] of Object.entries(data)) r[k] = v === Prisma.DbNull ? null : v;
      return r;
    }),
    updateMany: vi.fn(async () => ({ count: 0 })),
    count: vi.fn(async () => rows.length),
  };
  const scoped = {
    flow,
    flowRun: { updateMany: vi.fn(async () => ({ count: 0 })) },
    flowNodeStat: { findMany: vi.fn(async () => []) },
  };
  return { scoped, raw: scoped } as any;
}

const base = (extra: Record<string, unknown> = {}) => ({
  id: 'f1',
  tenantId: 't1',
  name: 'Main menu',
  enabled: false,
  trigger: 'KEYWORD',
  keywords: null,
  triggers: [{ id: 't', type: 'KEYWORD', keywords: 'menu', match: 'exact' }],
  runsCount: 0,
  graph: starterFlowGraph(),
  draftGraph: null,
  folderId: null,
  publishedAt: null,
  deletedAt: null,
  updatedAt: new Date(),
  ...extra,
});

const asOwner = <T>(fn: () => Promise<T>) => runWithTenantContext({ tenantId: 't1', role: 'CLIENT_OWNER' }, fn);

describe('Flows: drafts and publishing', () => {
  it('edits stay in the draft until Publish, then go live', async () => {
    env();
    const rows = [base({ publishedAt: new Date(), enabled: true })];
    const svc = new FlowsService(fakePrisma(rows));
    const edited = starterFlowGraph();
    (edited.nodes[1]!.data as { text: string }).text = 'New welcome text';

    await asOwner(() => svc.saveDraft('f1', { name: 'Main menu', triggers: rows[0]!.triggers, graph: edited }));
    expect((rows[0]!.graph as any).nodes[1].data.text).toBe('Hi! How can we help you today?');
    expect(rows[0]!.draftGraph).toBeTruthy();

    const dto = await asOwner(() => svc.get('f1'));
    expect(dto.hasDraft).toBe(true);
    expect((dto.graph.nodes[1]!.data as { text: string }).text).toBe('New welcome text');

    await asOwner(() => svc.publish('f1'));
    expect((rows[0]!.graph as any).nodes[1].data.text).toBe('New welcome text');
    expect(rows[0]!.draftGraph).toBeNull();
    expect(rows[0]!.enabled).toBe(true);
  });

  it('a never-published flow cannot be switched on; an older flow without drafts can', async () => {
    env();
    const rows = [base({ draftGraph: { graph: starterFlowGraph(), triggers: [] } }), base({ id: 'old' })];
    const svc = new FlowsService(fakePrisma(rows));
    await expect(asOwner(() => svc.setEnabled('f1', true))).rejects.toThrow('Publish this flow first.');
    await asOwner(() => svc.setEnabled('old', true));
    expect(rows[1]!.enabled).toBe(true);
  });

  it('a flow cannot start itself', async () => {
    env();
    const rows = [base()];
    const svc = new FlowsService(fakePrisma(rows));
    const g = flowGraphSchema.parse({
      nodes: [
        { id: 's', type: 'start', position: { x: 0, y: 0 }, data: {} },
        { id: 'j', type: 'startFlow', position: { x: 0, y: 0 }, data: { flowId: 'f1' } },
      ],
      edges: [{ id: 'e', source: 's', target: 'j' }],
    });
    await expect(asOwner(() => svc.saveDraft('f1', { name: 'x', triggers: [], graph: g }))).rejects.toThrow('can’t start itself');
  });
});

describe('Flows: preview', () => {
  it('walks the flow without sending anything and explains each step', async () => {
    env();
    const svc = new FlowsService(fakePrisma([base()]));
    const graph = flowGraphSchema.parse({
      nodes: [
        { id: 's', type: 'start', position: { x: 0, y: 0 }, data: {} },
        { id: 'm', type: 'menu', position: { x: 0, y: 0 }, data: { text: 'Pick one', options: [{ id: 'a', label: 'Prices' }, { id: 'b', label: 'Team' }] } },
        { id: 'act', type: 'actions', position: { x: 0, y: 0 }, data: { actions: [{ type: 'addTag', tag: 'Price Inquiry' }] } },
        { id: 'w', type: 'webhook', position: { x: 0, y: 0 }, data: { method: 'POST', url: 'https://hooks.example.com/x', headers: [], body: [], includeAll: true } },
        { id: 'ok', type: 'message', position: { x: 0, y: 0 }, data: { text: 'Sent!' } },
        { id: 'h', type: 'handoff', position: { x: 0, y: 0 }, data: { text: 'Connecting you.' } },
      ],
      edges: [
        { id: '1', source: 's', target: 'm' },
        { id: '2', source: 'm', target: 'act', sourceHandle: 'a' },
        { id: '3', source: 'act', target: 'w' },
        { id: '4', source: 'w', target: 'ok', sourceHandle: 'success' },
        { id: '5', source: 'm', target: 'h', sourceHandle: 'b' },
      ],
    });
    const first = await asOwner(() => svc.simulate({ graph }));
    expect(first.messages).toEqual([{ from: 'bot', text: 'Pick one\n\n1️⃣ Prices\n2️⃣ Team' }]);
    expect(first.state.status).toBe('AWAITING');

    const unclear = await asOwner(() => svc.simulate({ graph, state: first.state, input: 'kya haal hai' }));
    expect(unclear.messages[0]!.from).toBe('system');

    const second = await asOwner(() => svc.simulate({ graph, state: first.state, input: '1' }));
    expect(second.messages.map((m) => m.text)).toEqual([
      'Tag added: Price Inquiry',
      'Webhook to hooks.example.com (not sent in preview). Continuing as “Sent”.',
      'Sent!',
      'The flow ends. Your assistant answers from here.',
    ]);
    expect(second.ended).toBe(true);
    expect(second.state.tags).toEqual(['Price Inquiry']);
  });
});
