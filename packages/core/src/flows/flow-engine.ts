import type { FlowEdge, FlowGraph, FlowLeadField, FlowMedia, FlowNode } from '@replymate/shared';
import { detectLanguage, type GuardLanguage } from '../guard/topic-guard';

/**
 * Automation flow engine. Pure functions only: given a flow graph, where a customer is in it
 * and what they just sent, it returns what to send/save and where the customer is next.
 * The WhatsApp worker performs the returned actions and stores the new position.
 */

export type FlowRunStatus = 'AWAITING' | 'WAITING' | 'DONE' | 'HANDOFF' | 'CANCELLED';

export interface FlowContext {
  lead: Partial<Record<FlowLeadField, string | null>>;
  tags: string[];
  vars: Record<string, string>;
  lastAnswer?: string;
}

export type FlowAction =
  | { type: 'send'; text: string; media?: FlowMedia | null }
  | { type: 'saveLead'; field: FlowLeadField; value: string }
  | { type: 'tag'; tag: string }
  | { type: 'handoff'; text?: string };

export interface FlowStepResult {
  actions: FlowAction[];
  status: FlowRunStatus;
  /** Step the customer is parked on (menu/question/wait), null when finished. */
  currentNodeId: string | null;
  vars: Record<string, string>;
  resumeAt?: Date;
  cancelOnReply?: boolean;
  /** Set when the customer's reply did not match a menu option. */
  unmatched?: { reprompt: string };
  /** The flow ended on an "AI takes over" step. */
  handToAi?: boolean;
}

const MAX_STEPS_PER_TURN = 40;
const MAX_ANSWER_CHARS = 500;
const KEYCAPS = ['1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣', '6️⃣', '7️⃣', '8️⃣', '9️⃣', '🔟'];

const REPROMPT_LEAD: Record<GuardLanguage, string> = {
  en: 'Please reply with a number:',
  roman_ur: 'Number likh kar jawab dein:',
  ur: 'براہ کرم نمبر لکھ کر جواب دیں:',
  hi: 'कृपया नंबर लिखकर जवाब दें:',
  ar: 'يرجى الرد برقم:',
};

const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  first: 1, second: 2, third: 3, fourth: 4, fifth: 5,
  ek: 1, do: 2, teen: 3, char: 4, chaar: 4, panch: 5, paanch: 5, chay: 6, chhe: 6, che: 6,
  saat: 7, aath: 8, nau: 9, das: 10,
};

function menuOptionsText(options: Array<{ label: string }>): string {
  return options.map((o, i) => `${KEYCAPS[i] ?? `${i + 1}.`} ${o.label}`).join('\n');
}

export function formatMenu(node: Extract<FlowNode, { type: 'menu' }>): string {
  const body = node.data.text.trim();
  const list = menuOptionsText(node.data.options);
  return body ? `${body}\n\n${list}` : list;
}

function normalize(s: string): string {
  return s
    .toLowerCase()
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0)) // Urdu/Persian digits
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)) // Arabic digits
    .replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966)) // Devanagari digits
    .replace(/️?⃣/g, '') // keycap emoji -> plain digit
    .replace(/🔟/g, '10')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Returns the index of the chosen option, or -1 when the reply doesn't pick one clearly. */
export function matchMenuOption(input: string, options: Array<{ label: string }>): number {
  const n = normalize(input);
  if (!n) return -1;

  const digit = /^(?:option |no |number |#)?(\d{1,2})(?: .{0,12})?$/.exec(n);
  if (digit) {
    const idx = Number(digit[1]) - 1;
    return idx >= 0 && idx < options.length ? idx : -1;
  }
  const word = NUMBER_WORDS[n];
  if (word && word <= options.length) {
    // "do" also means "give" in Roman Urdu; only accept it when it's the whole reply
    return word - 1;
  }

  const labels = options.map((o) => normalize(o.label));
  const exact = labels.findIndex((l) => l === n);
  if (exact >= 0) return exact;

  const hits = labels
    .map((l, i) => ({ l, i }))
    .filter(({ l }) => (l.length >= 3 && n.includes(l)) || (n.length >= 3 && l.includes(n)));
  return hits.length === 1 ? hits[0]!.i : -1;
}

export function menuReprompt(node: Extract<FlowNode, { type: 'menu' }>, customerText: string): string {
  return `${REPROMPT_LEAD[detectLanguage(customerText)]}\n${menuOptionsText(node.data.options)}`;
}

function findNode(graph: FlowGraph, id: string | null | undefined): FlowNode | undefined {
  return id ? graph.nodes.find((n) => n.id === id) : undefined;
}

function nextEdge(graph: FlowGraph, from: string, handle?: string | null): FlowEdge | undefined {
  return graph.edges.find(
    (e) => e.source === from && (handle ? e.sourceHandle === handle : !e.sourceHandle || e.sourceHandle === 'next'),
  );
}

function fieldValue(ctx: FlowContext, node: Extract<FlowNode, { type: 'condition' }>): string {
  const { field, variable } = node.data;
  if (field === 'variable') return variable ? (ctx.vars[variable] ?? '') : '';
  if (field === 'lastAnswer') return ctx.lastAnswer ?? '';
  if (field === 'tag') return ctx.tags.join(',');
  return ctx.lead[field] ?? '';
}

export function evaluateCondition(node: Extract<FlowNode, { type: 'condition' }>, ctx: FlowContext): boolean {
  const { operator, field } = node.data;
  const expected = normalize(node.data.value ?? '');
  if (field === 'tag') {
    const tags = ctx.tags.map(normalize);
    if (operator === 'is_empty') return tags.length === 0;
    if (operator === 'not_empty') return tags.length > 0;
    return operator === 'equals' ? tags.includes(expected) : tags.some((t) => t.includes(expected));
  }
  const actual = normalize(fieldValue(ctx, node));
  switch (operator) {
    case 'is_empty':
      return actual.length === 0;
    case 'not_empty':
      return actual.length > 0;
    case 'equals':
      return actual === expected;
    case 'contains':
      return expected.length > 0 && actual.includes(expected);
  }
}

function waitMs(node: Extract<FlowNode, { type: 'wait' }>): number {
  const unit = node.data.unit === 'days' ? 86_400_000 : node.data.unit === 'hours' ? 3_600_000 : 60_000;
  return node.data.amount * unit;
}

/** Runs steps from `nodeId` until the flow needs the customer, a timer, or ends. */
function walk(
  graph: FlowGraph,
  nodeId: string | null | undefined,
  ctx: FlowContext,
  now: Date,
  actions: FlowAction[],
): FlowStepResult {
  let current = findNode(graph, nodeId);
  for (let i = 0; current && i < MAX_STEPS_PER_TURN; i++) {
    const node: FlowNode = current;
    switch (node.type) {
      case 'start':
        current = findNode(graph, nextEdge(graph, node.id)?.target);
        break;
      case 'message':
        if (node.data.text.trim() || node.data.media) {
          actions.push({ type: 'send', text: node.data.text.trim(), media: node.data.media ?? null });
        }
        current = findNode(graph, nextEdge(graph, node.id)?.target);
        break;
      case 'menu':
        actions.push({ type: 'send', text: formatMenu(node) });
        return { actions, status: 'AWAITING', currentNodeId: node.id, vars: ctx.vars };
      case 'question':
        actions.push({ type: 'send', text: node.data.text.trim() });
        return { actions, status: 'AWAITING', currentNodeId: node.id, vars: ctx.vars };
      case 'condition':
        current = findNode(graph, nextEdge(graph, node.id, evaluateCondition(node, ctx) ? 'yes' : 'no')?.target);
        break;
      case 'tag': {
        const tag = node.data.tag.trim();
        if (tag && !ctx.tags.includes(tag)) {
          ctx.tags.push(tag);
          actions.push({ type: 'tag', tag });
        }
        current = findNode(graph, nextEdge(graph, node.id)?.target);
        break;
      }
      case 'wait':
        return {
          actions,
          status: 'WAITING',
          currentNodeId: node.id,
          vars: ctx.vars,
          resumeAt: new Date(now.getTime() + waitMs(node)),
          cancelOnReply: node.data.cancelOnReply,
        };
      case 'handoff':
        actions.push({ type: 'handoff', text: node.data.text?.trim() || undefined });
        return { actions, status: 'HANDOFF', currentNodeId: null, vars: ctx.vars };
      case 'ai':
        return { actions, status: 'DONE', currentNodeId: null, vars: ctx.vars, handToAi: true };
    }
  }
  // Reached the end of a branch (or a loop guard): the AI handles anything else
  return { actions, status: 'DONE', currentNodeId: null, vars: ctx.vars, handToAi: true };
}

export function startFlow(graph: FlowGraph, ctx: FlowContext, now = new Date()): FlowStepResult {
  const start = graph.nodes.find((n) => n.type === 'start');
  return walk(graph, start?.id, ctx, now, []);
}

/**
 * Continues a run. `input` is the customer's reply when the run is AWAITING;
 * pass null when a WAITING timer is due.
 */
export function continueFlow(
  graph: FlowGraph,
  run: { status: FlowRunStatus; currentNodeId: string | null },
  input: string | null,
  ctx: FlowContext,
  now = new Date(),
): FlowStepResult {
  const node = findNode(graph, run.currentNodeId);
  if (!node) return { actions: [], status: 'DONE', currentNodeId: null, vars: ctx.vars, handToAi: true };

  if (run.status === 'WAITING') {
    return walk(graph, nextEdge(graph, node.id)?.target, ctx, now, []);
  }

  const answer = (input ?? '').trim();
  if (node.type === 'menu') {
    const idx = matchMenuOption(answer, node.data.options);
    if (idx < 0) {
      return {
        actions: [],
        status: 'AWAITING',
        currentNodeId: node.id,
        vars: ctx.vars,
        unmatched: { reprompt: menuReprompt(node, answer) },
      };
    }
    const option = node.data.options[idx]!;
    ctx.lastAnswer = option.label;
    return walk(graph, nextEdge(graph, node.id, option.id)?.target, ctx, now, []);
  }

  if (node.type === 'question') {
    const value = answer.slice(0, MAX_ANSWER_CHARS);
    const actions: FlowAction[] = [];
    ctx.lastAnswer = value;
    if (node.data.saveTo === 'variable') {
      if (node.data.variable) ctx.vars = { ...ctx.vars, [node.data.variable]: value };
    } else {
      ctx.lead = { ...ctx.lead, [node.data.saveTo]: value };
      actions.push({ type: 'saveLead', field: node.data.saveTo, value });
    }
    return walk(graph, nextEdge(graph, node.id)?.target, ctx, now, actions);
  }

  // Parked on a step that doesn't take input: just carry on
  return walk(graph, nextEdge(graph, node.id)?.target, ctx, now, []);
}

/** True when the message is one of the flow's keywords (whole word, any case). */
export function matchesKeyword(message: string, keywords: string | null | undefined): boolean {
  if (!keywords) return false;
  const text = ` ${normalize(message)} `;
  if (text.trim().length === 0 || text.length > 80) return false;
  return keywords
    .split(',')
    .map((k) => normalize(k))
    .filter(Boolean)
    .some((k) => text.includes(` ${k} `));
}
