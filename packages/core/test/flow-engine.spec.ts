import { describe, expect, it, vi } from 'vitest';
import { flowGraphSchema, saveFlowSchema, starterFlowGraph, type FlowGraph } from '@replymate/shared';
import { callWebhook } from '../src/flows/webhook';
import { isGeneralOpener } from '../src/rag/rag-pipeline.service';
import {
  buildWebhookRequest,
  continueAfterWebhook,
  renderTemplate,
  templateValues,
  validateFormAnswer,
  continueFlow,
  matchesTrigger,
  pickBranch,
  evaluateCondition,
  matchesKeyword,
  matchMenuOption,
  startFlow,
  type FlowContext,
} from '../src/flows/flow-engine';

const ctx = (): FlowContext => ({ lead: {}, tags: [], vars: {} });
const options = [{ label: 'Prices' }, { label: 'Place an order' }, { label: 'Talk to our team' }];

const graph: FlowGraph = flowGraphSchema.parse({
  nodes: [
    { id: 's', type: 'start', position: { x: 0, y: 0 }, data: {} },
    { id: 'hello', type: 'message', position: { x: 0, y: 0 }, data: { text: 'Welcome to Lahore Paints!' } },
    {
      id: 'm',
      type: 'menu',
      position: { x: 0, y: 0 },
      data: { text: 'What do you need?', options: [{ id: 'a', label: 'Prices' }, { id: 'b', label: 'Order' }, { id: 'c', label: 'Team' }] },
    },
    { id: 'pdf', type: 'message', position: { x: 0, y: 0 }, data: { text: 'Here is our price list', media: { storageKey: 'k/price.pdf', mimeType: 'application/pdf', fileName: 'Price list.pdf' } } },
    { id: 'q', type: 'question', position: { x: 0, y: 0 }, data: { text: 'Which city are you in?', saveTo: 'city' } },
    { id: 'cond', type: 'condition', position: { x: 0, y: 0 }, data: { field: 'city', operator: 'contains', value: 'lahore' } },
    { id: 'tagL', type: 'tag', position: { x: 0, y: 0 }, data: { tag: 'Lahore' } },
    { id: 'local', type: 'message', position: { x: 0, y: 0 }, data: { text: 'Free delivery in Lahore!' } },
    { id: 'other', type: 'message', position: { x: 0, y: 0 }, data: { text: 'Delivery takes 3 days.' } },
    { id: 'w', type: 'wait', position: { x: 0, y: 0 }, data: { amount: 2, unit: 'hours', cancelOnReply: true } },
    { id: 'fu', type: 'message', position: { x: 0, y: 0 }, data: { text: 'Still interested? Reply to order.' } },
    { id: 'h', type: 'handoff', position: { x: 0, y: 0 }, data: { text: 'Connecting you to our team.' } },
    { id: 'ai', type: 'ai', position: { x: 0, y: 0 }, data: {} },
  ],
  edges: [
    { id: '1', source: 's', target: 'hello' },
    { id: '2', source: 'hello', target: 'm' },
    { id: '3', source: 'm', target: 'pdf', sourceHandle: 'a' },
    { id: '4', source: 'pdf', target: 'ai' },
    { id: '5', source: 'm', target: 'q', sourceHandle: 'b' },
    { id: '6', source: 'm', target: 'h', sourceHandle: 'c' },
    { id: '7', source: 'q', target: 'cond' },
    { id: '8', source: 'cond', target: 'tagL', sourceHandle: 'yes' },
    { id: '9', source: 'tagL', target: 'local' },
    { id: '10', source: 'cond', target: 'other', sourceHandle: 'no' },
    { id: '11', source: 'local', target: 'w' },
    { id: '12', source: 'w', target: 'fu' },
  ],
});

describe('Flow engine', () => {
  it('starts: sends the welcome and the numbered menu, then waits for a reply', () => {
    const r = startFlow(graph, ctx());
    expect(r.status).toBe('AWAITING');
    expect(r.currentNodeId).toBe('m');
    expect(r.actions).toEqual([
      { type: 'send', text: 'Welcome to Lahore Paints!', media: null },
      { type: 'send', text: 'What do you need?\n\n1️⃣ Prices\n2️⃣ Order\n3️⃣ Team' },
    ]);
  });

  it('menu choice 1 sends the PDF and hands over to the AI', () => {
    const r = continueFlow(graph, { status: 'AWAITING', currentNodeId: 'm' }, '1', ctx());
    expect(r.actions[0]).toMatchObject({ type: 'send', media: { fileName: 'Price list.pdf' } });
    expect(r.status).toBe('DONE');
    expect(r.handToAi).toBe(true);
  });

  it('question saves the answer, condition branches, tag is added, then a wait timer starts', () => {
    const c = ctx();
    const asked = continueFlow(graph, { status: 'AWAITING', currentNodeId: 'm' }, 'order', c);
    expect(asked.currentNodeId).toBe('q');
    const now = new Date('2026-12-09T10:00:00Z');
    const r = continueFlow(graph, { status: 'AWAITING', currentNodeId: 'q' }, 'DHA Lahore', c, now);
    expect(r.actions).toEqual([
      { type: 'saveLead', field: 'city', value: 'DHA Lahore' },
      { type: 'tag', tag: 'Lahore' },
      { type: 'send', text: 'Free delivery in Lahore!', media: null },
    ]);
    expect(r.status).toBe('WAITING');
    expect(r.resumeAt?.toISOString()).toBe('2026-12-09T12:00:00.000Z');
    expect(r.cancelOnReply).toBe(true);

    const resumed = continueFlow(graph, { status: 'WAITING', currentNodeId: 'w' }, null, c);
    expect(resumed.actions).toEqual([{ type: 'send', text: 'Still interested? Reply to order.', media: null }]);
    expect(resumed.status).toBe('DONE');
  });

  it('other cities take the "no" branch', () => {
    const r = continueFlow(graph, { status: 'AWAITING', currentNodeId: 'q' }, 'Karachi', ctx());
    expect(r.actions.at(-1)).toMatchObject({ text: 'Delivery takes 3 days.' });
  });

  it('team option hands the chat to a person', () => {
    const r = continueFlow(graph, { status: 'AWAITING', currentNodeId: 'm' }, '3', ctx());
    expect(r.status).toBe('HANDOFF');
    expect(r.actions).toEqual([{ type: 'handoff', text: 'Connecting you to our team.' }]);
  });

  it('an unclear reply keeps the menu open and returns a reprompt in the customer language', () => {
    const r = continueFlow(graph, { status: 'AWAITING', currentNodeId: 'm' }, 'aap ki shop kahan hai?', ctx());
    expect(r.status).toBe('AWAITING');
    expect(r.unmatched?.reprompt).toContain('Number likh kar jawab dein');
    expect(r.unmatched?.reprompt).toContain('1️⃣ Prices');
  });

  it('stops looping flows safely', () => {
    const loop = flowGraphSchema.parse({
      nodes: [
        { id: 's', type: 'start', position: { x: 0, y: 0 }, data: {} },
        { id: 't', type: 'tag', position: { x: 0, y: 0 }, data: { tag: 'x' } },
      ],
      edges: [
        { id: '1', source: 's', target: 't' },
        { id: '2', source: 't', target: 't' },
      ],
    });
    const r = startFlow(loop, ctx());
    expect(r.status).toBe('DONE');
    expect(r.actions).toHaveLength(1);
  });
});

describe('Menu reply matching', () => {
  it.each([
    ['1', 0],
    ['2', 1],
    [' 3. ', 2],
    ['2️⃣', 1],
    ['۲', 1],
    ['٣', 2],
    ['option 2', 1],
    ['two', 1],
    ['teen', 2],
    ['prices', 0],
    ['Place an order', 1],
    ['i want to place an order please', 1],
    ['team', 2],
  ])('"%s" picks option %i', (input, idx) => {
    expect(matchMenuOption(input, options)).toBe(idx);
  });

  it.each(['7', '0', 'hello', 'kya haal hai', '', 'no'])('"%s" matches nothing', (input) => {
    expect(matchMenuOption(input, options)).toBe(-1);
  });
});

describe('Keywords, conditions and validation', () => {
  it('matches whole-word keywords only', () => {
    expect(matchesKeyword('Menu', 'menu, start')).toBe(true);
    expect(matchesKeyword('menu please', 'menu')).toBe(true);
    expect(matchesKeyword('menus', 'menu')).toBe(false);
    expect(matchesKeyword('price list bhejo', 'price list')).toBe(true);
    expect(matchesKeyword('hi', null)).toBe(false);
  });

  it('evaluates tag and empty conditions', () => {
    const c: FlowContext = { lead: { name: '' }, tags: ['VIP'], vars: { order: '123' } };
    const node = (data: object) => ({ id: 'c', type: 'condition' as const, position: { x: 0, y: 0 }, data: { value: '', ...data } }) as never;
    expect(evaluateCondition(node({ field: 'tag', operator: 'equals', value: 'vip' }), c)).toBe(true);
    expect(evaluateCondition(node({ field: 'name', operator: 'is_empty' }), c)).toBe(true);
    expect(evaluateCondition(node({ field: 'variable', variable: 'order', operator: 'not_empty' }), c)).toBe(true);
  });

  it('starter flow is valid and keyword flows need keywords', () => {
    expect(flowGraphSchema.safeParse(starterFlowGraph()).success).toBe(true);
    const base = { name: 'Main menu', graph: starterFlowGraph() };
    expect(saveFlowSchema.safeParse({ ...base, triggers: [{ id: 't', type: 'KEYWORD', keywords: '' }] }).success).toBe(false);
    expect(saveFlowSchema.safeParse({ ...base, triggers: [{ id: 't', type: 'NEW_CUSTOMER' }] }).success).toBe(true);
    expect(saveFlowSchema.safeParse({ ...base, triggers: [] }).success).toBe(true);
  });

  it('rejects broken graphs', () => {
    const g = starterFlowGraph();
    expect(flowGraphSchema.safeParse({ ...g, edges: [...g.edges, { id: 'x', source: 'menu1', target: 'gone' }] }).success).toBe(false);
    expect(flowGraphSchema.safeParse({ ...g, nodes: g.nodes.filter((n) => n.type !== 'start') }).success).toBe(false);
  });
});

describe('Form step', () => {
  const formGraph = flowGraphSchema.parse({
    nodes: [
      { id: 's', type: 'start', position: { x: 0, y: 0 }, data: {} },
      {
        id: 'f',
        type: 'form',
        position: { x: 0, y: 0 },
        data: {
          intro: 'A few quick details please.',
          fields: [
            { id: 'a', label: 'Your name?', key: 'name', type: 'text', required: true, saveTo: 'name' },
            { id: 'b', label: 'Your email?', key: 'email', type: 'email', required: true },
            { id: 'c', label: 'Size?', key: 'size', type: 'choice', required: true, options: ['Small', 'Large'] },
            { id: 'd', label: 'Need delivery?', key: 'delivery', type: 'yes_no', required: true },
            { id: 'e', label: 'Any notes?', key: 'extra', type: 'text', required: false },
          ],
          doneText: 'Thanks!',
        },
      },
      { id: 'w', type: 'webhook', position: { x: 0, y: 0 }, data: { method: 'POST', url: 'https://hooks.example.com/x', headers: [], body: [{ key: 'size_label', value: 'Size: {{size}}' }], includeAll: true } },
      { id: 'ok', type: 'message', position: { x: 0, y: 0 }, data: { text: 'Booked!' } },
      { id: 'bad', type: 'handoff', position: { x: 0, y: 0 }, data: { text: 'Our team will finish your booking.' } },
    ],
    edges: [
      { id: '1', source: 's', target: 'f' },
      { id: '2', source: 'f', target: 'w' },
      { id: '3', source: 'w', target: 'ok', sourceHandle: 'success' },
      { id: '4', source: 'w', target: 'bad', sourceHandle: 'failed' },
    ],
  });

  it('asks each field in turn, re-asks invalid answers, saves answers, then reaches the webhook', () => {
    const c: FlowContext = { lead: {}, tags: [], vars: {}, phone: '923001112233' };
    const start = startFlow(formGraph, c);
    expect(start.actions).toEqual([
      { type: 'send', text: 'A few quick details please.' },
      { type: 'send', text: 'Your name?' },
    ]);
    const run = { status: 'AWAITING' as const, currentNodeId: 'f' };

    const r1 = continueFlow(formGraph, run, 'Faisal', c);
    expect(r1.actions).toEqual([
      { type: 'saveLead', field: 'name', value: 'Faisal' },
      { type: 'send', text: 'Your email?' },
    ]);

    const bad = continueFlow(formGraph, run, 'faisal at gmail', c);
    expect(bad.actions[0]).toMatchObject({ type: 'send', text: expect.stringContaining('email') });
    expect(bad.status).toBe('AWAITING');

    const r2 = continueFlow(formGraph, run, ' Faisal@Gmail.com ', c);
    expect(c.vars.email).toBe('faisal@gmail.com');
    expect(r2.actions[0]).toMatchObject({ text: 'Size?\n\n1️⃣ Small\n2️⃣ Large' });

    continueFlow(formGraph, run, '2', c);
    expect(c.vars.size).toBe('Large');
    continueFlow(formGraph, run, 'haan', c);
    expect(c.vars.delivery).toBe('Yes');

    const done = continueFlow(formGraph, run, 'skip', c);
    expect(c.vars.extra).toBeUndefined();
    expect(done.actions).toEqual([{ type: 'send', text: 'Thanks!' }]);
    expect(done.pendingWebhook).toEqual({ nodeId: 'w' });
    expect(Object.keys(done.vars).some((k) => k.startsWith('__'))).toBe(false);

    const node = formGraph.nodes.find((n) => n.id === 'w')!;
    const req = buildWebhookRequest(node.data as never, c, new Date('2026-12-09T00:00:00Z'));
    expect(req.payload).toMatchObject({
      phone: '923001112233',
      name: 'Faisal',
      email: 'faisal@gmail.com',
      size: 'Large',
      delivery: 'Yes',
      size_label: 'Size: Large',
      submitted_at: '2026-12-09T00:00:00.000Z',
    });

    expect(continueAfterWebhook(formGraph, 'w', true, c).actions).toEqual([{ type: 'send', text: 'Booked!', media: null }]);
    expect(continueAfterWebhook(formGraph, 'w', false, c).status).toBe('HANDOFF');
  });

  it('keeps the customer moving after three wrong answers', () => {
    const c: FlowContext = { lead: {}, tags: [], vars: {} };
    startFlow(formGraph, c);
    const run = { status: 'AWAITING' as const, currentNodeId: 'f' };
    continueFlow(formGraph, run, 'Ali', c);
    continueFlow(formGraph, run, 'nope', c);
    continueFlow(formGraph, run, 'still no', c);
    const third = continueFlow(formGraph, run, 'no email', c);
    expect(c.vars.email).toBe('no email');
    expect(third.actions.at(-1)).toMatchObject({ text: expect.stringContaining('Size?') });
  });

  it.each([
    ['phone', '+92 300 111-2233', '+923001112233'],
    ['phone', '۰۳۰۰۱۱۱۲۲۳۳', '03001112233'],
    ['phone', '123', null],
    ['number', '1,500 rupees', '1500'],
    ['number', 'abc', null],
    ['yes_no', 'nahi', 'No'],
    ['yes_no', 'maybe', null],
  ] as const)('validates %s "%s"', (type, input, expected) => {
    expect(validateFormAnswer({ id: 'x', label: 'q', key: 'k', type, required: true }, input)).toBe(expected);
  });

  it('webhook templates only expose real answers', () => {
    const c: FlowContext = { lead: { name: 'Sara' }, tags: ['VIP'], vars: { __fi_f: '2', order: 'A-17' }, phone: '92300' };
    expect(templateValues(c)).toEqual({ name: 'Sara', order: 'A-17', phone: '92300', tags: 'VIP' });
    expect(renderTemplate('Hi {{name}}, order {{ order }} {{missing}}', templateValues(c))).toBe('Hi Sara, order A-17 ');
    const get = buildWebhookRequest({ method: 'GET', url: 'https://x.io/h?ref={{order}}', headers: [], body: [], includeAll: false }, c);
    expect(get.url).toBe('https://x.io/h?ref=A-17');
  });

  it('webhook graph validation needs https', () => {
    const g = JSON.parse(JSON.stringify(formGraph)) as FlowGraph;
    (g.nodes.find((n) => n.id === 'w')!.data as { url: string }).url = 'http://127.0.0.1/x';
    expect(flowGraphSchema.safeParse(g).success).toBe(false);
  });
});

describe('Webhook calls', () => {
  it('blocks private addresses and plain http', async () => {
    const fetchSpy = vi.fn();
    const base = { method: 'POST' as const, headers: {}, payload: {} };
    expect((await callWebhook({ ...base, url: 'https://127.0.0.1/x' }, fetchSpy)).ok).toBe(false);
    expect((await callWebhook({ ...base, url: 'https://10.0.0.5/x' }, fetchSpy)).ok).toBe(false);
    expect((await callWebhook({ ...base, url: 'http://93.184.216.34/x' }, fetchSpy)).ok).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('posts JSON to public https addresses and reads the status', async () => {
    const fetchSpy = vi.fn(async () => new Response('', { status: 201 }));
    const r = await callWebhook({ method: 'POST', url: 'https://93.184.216.34/hook', headers: { 'x-key': '1' }, payload: { a: 'b' } }, fetchSpy as never);
    expect(r).toEqual({ ok: true, status: 201 });
    const [, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.redirect).toBe('manual');
    expect(init.body).toBe('{"a":"b"}');
    const failing = vi.fn(async () => new Response('', { status: 500 }));
    expect((await callWebhook({ method: 'POST', url: 'https://93.184.216.34/hook', headers: {}, payload: {} }, failing as never)).ok).toBe(false);
  });
});

describe('New steps: actions, randomizer, start another flow', () => {
  const g = flowGraphSchema.parse({
    nodes: [
      { id: 's', type: 'start', position: { x: 0, y: 0 }, data: {} },
      {
        id: 'act',
        type: 'actions',
        position: { x: 0, y: 0 },
        data: {
          actions: [
            { type: 'addTag', tag: 'Price Inquiry' },
            { type: 'removeTag', tag: 'Cold' },
            { type: 'setField', field: 'interest', value: 'Paint for {{city}}' },
            { type: 'setField', field: 'variable', variable: 'source', value: 'menu' },
            { type: 'setStage', stage: 'INTERESTED' },
            { type: 'notifyTeam', text: '{{name}} asked for prices' },
          ],
        },
      },
      { id: 'r', type: 'randomizer', position: { x: 0, y: 0 }, data: { branches: [{ id: 'a', label: 'A', weight: 70 }, { id: 'b', label: 'B', weight: 30 }] } },
      { id: 'ma', type: 'message', position: { x: 0, y: 0 }, data: { text: 'Version A' } },
      { id: 'jump', type: 'startFlow', position: { x: 0, y: 0 }, data: { flowId: 'flow-2' } },
      { id: 'note', type: 'comment', position: { x: 0, y: 0 }, data: { text: 'Remember to update prices', color: 'yellow' } },
    ],
    edges: [
      { id: '1', source: 's', target: 'act' },
      { id: '2', source: 'act', target: 'r' },
      { id: '3', source: 'r', target: 'ma', sourceHandle: 'a' },
      { id: '4', source: 'r', target: 'jump', sourceHandle: 'b' },
    ],
  });

  it('runs every action and follows the randomizer branch', () => {
    const c: FlowContext = { lead: { name: 'Ali', city: 'Lahore' }, tags: ['Cold'], vars: {}, random: () => 0.1 };
    const r = startFlow(g, c);
    expect(r.actions).toEqual([
      { type: 'tag', tag: 'Price Inquiry' },
      { type: 'untag', tag: 'Cold' },
      { type: 'saveLead', field: 'interest', value: 'Paint for Lahore' },
      { type: 'setStage', stage: 'INTERESTED' },
      { type: 'notify', text: 'Ali asked for prices' },
      { type: 'send', text: 'Version A', media: null },
    ]);
    expect(c.vars.source).toBe('menu');
    expect(c.tags).toEqual(['Price Inquiry']);
    expect(r.visits).toEqual(expect.arrayContaining([{ nodeId: 'r', handle: 'a' }, { nodeId: 'ma' }]));
  });

  it('the other branch starts another flow', () => {
    const r = startFlow(g, { lead: {}, tags: [], vars: {}, random: () => 0.95 });
    expect(r.jumpToFlow).toBe('flow-2');
    expect(r.status).toBe('DONE');
  });

  it('randomizer weights are respected', () => {
    let seed = 1;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    let a = 0;
    for (let i = 0; i < 2000; i++) if (pickBranch([{ id: 'a', weight: 70 }, { id: 'b', weight: 30 }], rnd).id === 'a') a++;
    expect(a / 2000).toBeGreaterThan(0.65);
    expect(a / 2000).toBeLessThan(0.75);
  });

  it('records which menu option was chosen', () => {
    const r = continueFlow(starterFlowGraph(), { status: 'AWAITING', currentNodeId: 'menu1' }, '2', { lead: {}, tags: [], vars: {} });
    expect(r.visits?.[0]).toEqual({ nodeId: 'menu1', handle: 'o2' });
  });
});

describe('Keyword trigger matching', () => {
  const t = (keywords: string, match: 'exact' | 'contains' | 'starts') => ({ type: 'KEYWORD' as const, keywords, match });
  it.each([
    ['Menu', t('menu', 'exact'), true],
    ['menu please', t('menu', 'exact'), false],
    ['menu please', t('menu', 'contains'), true],
    ['show me the price list', t('price list, rate', 'contains'), true],
    ['menus', t('menu', 'contains'), false],
    ['price kya hai', t('price', 'starts'), true],
    ['what price', t('price', 'starts'), false],
    ['', t('menu', 'contains'), false],
  ] as const)('"%s" %j -> %s', (msg, trig, expected) => {
    expect(matchesTrigger(msg, trig)).toBe(expected);
  });
});

describe('isGeneralOpener', () => {
  it.each(['hi', 'Hello!', 'salam', 'AOA', 'assalam o alaikum', 'good morning', 'how are you?', 'kya haal hai'])(
    'treats "%s" as a general opener',
    (text) => expect(isGeneralOpener(text)).toBe(true),
  );
  it.each(['thanks', 'ok', 'bye', 'price of weathershield?', 'hi, what is the price of 4 litre?', 'tell me about diamond paints'])(
    'does not treat "%s" as a general opener',
    (text) => expect(isGeneralOpener(text)).toBe(false),
  );
});
