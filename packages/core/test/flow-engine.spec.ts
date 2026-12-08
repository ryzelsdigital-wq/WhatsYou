import { describe, expect, it } from 'vitest';
import { flowGraphSchema, saveFlowSchema, starterFlowGraph, type FlowGraph } from '@replymate/shared';
import {
  continueFlow,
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
    const base = { name: 'Main menu', enabled: true, graph: starterFlowGraph() };
    expect(saveFlowSchema.safeParse({ ...base, trigger: 'KEYWORD', keywords: '' }).success).toBe(false);
    expect(saveFlowSchema.safeParse({ ...base, trigger: 'NEW_CUSTOMER' }).success).toBe(true);
  });

  it('rejects broken graphs', () => {
    const g = starterFlowGraph();
    expect(flowGraphSchema.safeParse({ ...g, edges: [...g.edges, { id: 'x', source: 'menu1', target: 'gone' }] }).success).toBe(false);
    expect(flowGraphSchema.safeParse({ ...g, nodes: g.nodes.filter((n) => n.type !== 'start') }).success).toBe(false);
  });
});
