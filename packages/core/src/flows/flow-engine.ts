import type { FlowEdge, FlowGraph, FlowLeadField, FlowMedia, FlowNode, FlowTriggerDef, FormField } from '@replymate/shared';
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
  /** Customer's WhatsApp number, available to webhooks as {{phone}}. */
  phone?: string;
  /** Random source for randomizer steps (tests pass a fixed one). Not stored. */
  random?: () => number;
}

export type FlowAction =
  | { type: 'send'; text: string; media?: FlowMedia | null }
  | { type: 'saveLead'; field: FlowLeadField; value: string }
  | { type: 'tag'; tag: string }
  | { type: 'untag'; tag: string }
  | { type: 'setStage'; stage: 'NEW' | 'INTERESTED' | 'FOLLOW_UP' | 'CONVERTED' | 'LOST' }
  | { type: 'notify'; text: string }
  | { type: 'handoff'; text?: string };

/** A step that ran, or the menu option / branch that was taken from it (for stats). */
export interface FlowVisit {
  nodeId: string;
  handle?: string;
}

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
  /** A webhook step must be called; then call continueAfterWebhook with the outcome. */
  pendingWebhook?: { nodeId: string };
  /** The flow ended on a "start another flow" step. */
  jumpToFlow?: string;
  /** Steps run and choices taken during this turn (counts only, for stats). */
  visits?: FlowVisit[];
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

// ---------------------------------------------------------------------------
// Form step
// ---------------------------------------------------------------------------

type FormNode = Extract<FlowNode, { type: 'form' }>;
type WebhookNode = Extract<FlowNode, { type: 'webhook' }>;

const INVALID: Record<string, Record<GuardLanguage, string>> = {
  email: {
    en: 'That doesn’t look like an email address. Please try again:',
    roman_ur: 'Ye email sahi nahi lag raha. Dobara likhein:',
    ur: 'یہ ای میل درست نہیں لگ رہی۔ دوبارہ لکھیں:',
    hi: 'यह ईमेल सही नहीं लग रहा। फिर से लिखें:',
    ar: 'يبدو أن البريد الإلكتروني غير صحيح. حاول مرة أخرى:',
  },
  phone: {
    en: 'Please send a valid phone number:',
    roman_ur: 'Sahi phone number likhein:',
    ur: 'براہ کرم درست فون نمبر لکھیں:',
    hi: 'कृपया सही फ़ोन नंबर लिखें:',
    ar: 'يرجى إرسال رقم هاتف صحيح:',
  },
  number: {
    en: 'Please reply with a number:',
    roman_ur: 'Sirf number likhein:',
    ur: 'براہ کرم صرف نمبر لکھیں:',
    hi: 'कृपया सिर्फ़ नंबर लिखें:',
    ar: 'يرجى الرد برقم:',
  },
  choice: REPROMPT_LEAD,
  yes_no: {
    en: 'Please reply Yes or No:',
    roman_ur: 'Haan ya Nahi mein jawab dein:',
    ur: 'براہ کرم ہاں یا نہیں میں جواب دیں:',
    hi: 'कृपया हाँ या नहीं में जवाब दें:',
    ar: 'يرجى الرد بنعم أو لا:',
  },
  text: {
    en: 'Please type your answer:',
    roman_ur: 'Apna jawab likhein:',
    ur: 'براہ کرم اپنا جواب لکھیں:',
    hi: 'कृपया अपना जवाब लिखें:',
    ar: 'يرجى كتابة إجابتك:',
  },
};

const YES = new Set(['yes', 'y', 'yeah', 'yep', 'ok', 'haan', 'han', 'ha', 'hn', 'ji', 'jee', 'g', 'bilkul', 'ہاں', 'جی', 'हाँ', 'हां', 'نعم', '1']);
const NO = new Set(['no', 'n', 'nope', 'nahi', 'nahin', 'nhi', 'na', 'نہیں', 'नहीं', 'لا', '2']);
const SKIP = new Set(['skip', 'chhoro', 'chodo', 'next', '-']);
const MAX_FORM_RETRIES = 3;

function asciiDigits(s: string): string {
  return s
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u0966-\u096F]/g, (d) => String(d.charCodeAt(0) - 0x0966));
}

function fieldPrompt(field: FormField): string {
  if (field.type === 'choice' && field.options?.length) {
    return `${field.label}\n\n${menuOptionsText(field.options.map((label) => ({ label })))}`;
  }
  if (field.type === 'yes_no') return `${field.label}\n\n${KEYCAPS[0]} Yes\n${KEYCAPS[1]} No`;
  return field.required ? field.label : `${field.label}\n(optional, reply "skip")`;
}

/** Checks and cleans an answer. Returns null when it doesn't fit the field. */
export function validateFormAnswer(field: FormField, raw: string): string | null {
  const answer = raw.trim().slice(0, MAX_ANSWER_CHARS);
  if (!answer) return null;
  switch (field.type) {
    case 'email': {
      const v = answer.replace(/\s+/g, '').toLowerCase();
      return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v) ? v : null;
    }
    case 'phone': {
      const v = asciiDigits(answer).replace(/[\s\-().]/g, '');
      return /^\+?\d{7,15}$/.test(v) ? v : null;
    }
    case 'number': {
      const v = asciiDigits(answer).replace(/[,\s]/g, '');
      const m = /^-?\d+(\.\d+)?/.exec(v);
      return m ? m[0] : null;
    }
    case 'choice': {
      const options = field.options ?? [];
      const idx = matchMenuOption(answer, options.map((label) => ({ label })));
      return idx >= 0 ? options[idx]! : null;
    }
    case 'yes_no': {
      const n = normalize(answer).split(' ')[0] ?? '';
      if (YES.has(n)) return 'Yes';
      if (NO.has(n)) return 'No';
      return null;
    }
    default:
      return answer;
  }
}

function formIndexKey(nodeId: string): string {
  return `__fi_${nodeId}`;
}
function formRetryKey(nodeId: string): string {
  return `__fr_${nodeId}`;
}

function startForm(node: FormNode, ctx: FlowContext, actions: FlowAction[]): FlowStepResult {
  ctx.vars = { ...ctx.vars, [formIndexKey(node.id)]: '0', [formRetryKey(node.id)]: '0' };
  if (node.data.intro?.trim()) actions.push({ type: 'send', text: node.data.intro.trim() });
  actions.push({ type: 'send', text: fieldPrompt(node.data.fields[0]!) });
  return { actions, status: 'AWAITING', currentNodeId: node.id, vars: ctx.vars };
}

/** Removes the form's internal counters once it's finished. */
function clearFormState(vars: Record<string, string>, nodeId: string): Record<string, string> {
  const { [formIndexKey(nodeId)]: _i, [formRetryKey(nodeId)]: _r, ...rest } = vars;
  return rest;
}

// ---------------------------------------------------------------------------
// Webhook step
// ---------------------------------------------------------------------------

/** Values available to webhook templates as {{name}}. Internal counters are excluded. */
export function templateValues(ctx: FlowContext): Record<string, string> {
  const values: Record<string, string> = {};
  for (const [k, v] of Object.entries(ctx.lead)) if (v) values[k] = v;
  for (const [k, v] of Object.entries(ctx.vars)) if (!k.startsWith('__')) values[k] = v;
  if (ctx.phone) values.phone = ctx.phone;
  if (ctx.tags.length) values.tags = ctx.tags.join(', ');
  if (ctx.lastAnswer) values.last_answer = ctx.lastAnswer;
  return values;
}

export function renderTemplate(template: string, values: Record<string, string>): string {
  return template.replace(/\{\{\s*([a-zA-Z][a-zA-Z0-9_]*)\s*\}\}/g, (_m, key: string) => values[key] ?? '');
}

export interface WebhookRequest {
  method: 'POST' | 'PUT' | 'GET';
  url: string;
  headers: Record<string, string>;
  payload: Record<string, string>;
}

export function buildWebhookRequest(
  data: Pick<WebhookNode['data'], 'method' | 'url' | 'headers' | 'body' | 'includeAll'>,
  ctx: FlowContext,
  now = new Date(),
): WebhookRequest {
  const values = templateValues(ctx);
  const payload: Record<string, string> = data.includeAll ? { ...values, submitted_at: now.toISOString() } : {};
  for (const { key, value } of data.body ?? []) payload[key] = renderTemplate(value, values);
  const headers: Record<string, string> = {};
  for (const { key, value } of data.headers ?? []) headers[key] = renderTemplate(value, values);
  let url = renderTemplate(data.url, Object.fromEntries(Object.entries(values).map(([k, v]) => [k, encodeURIComponent(v)])));
  if (data.method === 'GET' && Object.keys(payload).length) {
    const u = new URL(url);
    for (const [k, v] of Object.entries(payload)) u.searchParams.set(k, v);
    url = u.toString();
  }
  return { method: data.method, url, headers, payload };
}

// ---------------------------------------------------------------------------
// Actions and randomizer steps
// ---------------------------------------------------------------------------

function runStepActions(node: Extract<FlowNode, { type: 'actions' }>, ctx: FlowContext, actions: FlowAction[]): void {
  for (const a of node.data.actions) {
    switch (a.type) {
      case 'addTag':
        if (!ctx.tags.some((t) => t.toLowerCase() === a.tag.toLowerCase())) {
          ctx.tags.push(a.tag);
          actions.push({ type: 'tag', tag: a.tag });
        }
        break;
      case 'removeTag':
        if (ctx.tags.some((t) => t.toLowerCase() === a.tag.toLowerCase())) {
          ctx.tags = ctx.tags.filter((t) => t.toLowerCase() !== a.tag.toLowerCase());
          actions.push({ type: 'untag', tag: a.tag });
        }
        break;
      case 'setField': {
        const value = renderTemplate(a.value, templateValues(ctx)).slice(0, MAX_ANSWER_CHARS);
        if (a.field === 'variable') {
          if (a.variable) ctx.vars = { ...ctx.vars, [a.variable]: value };
        } else {
          ctx.lead = { ...ctx.lead, [a.field]: value };
          actions.push({ type: 'saveLead', field: a.field, value });
        }
        break;
      }
      case 'setStage':
        actions.push({ type: 'setStage', stage: a.stage });
        break;
      case 'notifyTeam':
        actions.push({ type: 'notify', text: renderTemplate(a.text, templateValues(ctx)).slice(0, 500) });
        break;
    }
  }
}

/** Picks a branch with probability proportional to its weight. */
export function pickBranch<T extends { weight: number }>(branches: T[], random: () => number): T {
  const total = branches.reduce((sum, b) => sum + Math.max(0, b.weight), 0) || 1;
  let roll = random() * total;
  for (const b of branches) {
    roll -= Math.max(0, b.weight);
    if (roll < 0) return b;
  }
  return branches[branches.length - 1]!;
}

/** Runs steps from `nodeId` until the flow needs the customer, a timer, or ends. */
function walk(
  graph: FlowGraph,
  nodeId: string | null | undefined,
  ctx: FlowContext,
  now: Date,
  actions: FlowAction[],
  visits: FlowVisit[] = [],
): FlowStepResult {
  const done = (r: Omit<FlowStepResult, 'visits'>): FlowStepResult => ({ ...r, visits });
  let current = findNode(graph, nodeId);
  for (let i = 0; current && i < MAX_STEPS_PER_TURN; i++) {
    const node: FlowNode = current;
    if (node.type !== 'comment') visits.push({ nodeId: node.id });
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
        return done({ actions, status: 'AWAITING', currentNodeId: node.id, vars: ctx.vars });
      case 'question':
        actions.push({ type: 'send', text: node.data.text.trim() });
        return done({ actions, status: 'AWAITING', currentNodeId: node.id, vars: ctx.vars });
      case 'condition': {
        const branch = evaluateCondition(node, ctx) ? 'yes' : 'no';
        visits.push({ nodeId: node.id, handle: branch });
        current = findNode(graph, nextEdge(graph, node.id, branch)?.target);
        break;
      }
      case 'actions':
        runStepActions(node, ctx, actions);
        current = findNode(graph, nextEdge(graph, node.id)?.target);
        break;
      case 'randomizer': {
        const branch = pickBranch(node.data.branches, ctx.random ?? Math.random);
        visits.push({ nodeId: node.id, handle: branch.id });
        current = findNode(graph, nextEdge(graph, node.id, branch.id)?.target);
        break;
      }
      case 'startFlow':
        return done({ actions, status: 'DONE', currentNodeId: null, vars: ctx.vars, jumpToFlow: node.data.flowId || undefined });
      case 'comment':
        current = undefined;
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
        return done({
          actions,
          status: 'WAITING',
          currentNodeId: node.id,
          vars: ctx.vars,
          resumeAt: new Date(now.getTime() + waitMs(node)),
          cancelOnReply: node.data.cancelOnReply,
        });
      case 'form':
        return done(startForm(node, ctx, actions));
      case 'webhook':
        return done({ actions, status: 'AWAITING', currentNodeId: node.id, vars: ctx.vars, pendingWebhook: { nodeId: node.id } });
      case 'handoff':
        actions.push({ type: 'handoff', text: node.data.text?.trim() || undefined });
        return done({ actions, status: 'HANDOFF', currentNodeId: null, vars: ctx.vars });
      case 'ai':
        return done({ actions, status: 'DONE', currentNodeId: null, vars: ctx.vars, handToAi: true });
    }
  }
  // Reached the end of a branch (or a loop guard): the AI handles anything else
  return done({ actions, status: 'DONE', currentNodeId: null, vars: ctx.vars, handToAi: true });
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
    return walk(graph, nextEdge(graph, node.id, option.id)?.target, ctx, now, [], [{ nodeId: node.id, handle: option.id }]);
  }

  if (node.type === 'form') {
    const fields = node.data.fields;
    const index = Math.min(Number(ctx.vars[formIndexKey(node.id)] ?? 0) || 0, fields.length - 1);
    const field = fields[index]!;
    const retries = Number(ctx.vars[formRetryKey(node.id)] ?? 0) || 0;
    const actions: FlowAction[] = [];
    const skipping = !field.required && SKIP.has(normalize(answer));
    let value = skipping ? '' : validateFormAnswer(field, answer);

    if (value === null) {
      if (retries + 1 < MAX_FORM_RETRIES) {
        ctx.vars = { ...ctx.vars, [formRetryKey(node.id)]: String(retries + 1) };
        const lead = INVALID[field.type]?.[detectLanguage(answer)] ?? INVALID.text!.en;
        const options =
          field.type === 'choice' && field.options?.length
            ? `\n${menuOptionsText(field.options.map((label) => ({ label })))}`
            : field.type === 'yes_no'
              ? `\n${KEYCAPS[0]} Yes\n${KEYCAPS[1]} No`
              : '';
        actions.push({ type: 'send', text: `${lead}${options}` });
        return { actions, status: 'AWAITING', currentNodeId: node.id, vars: ctx.vars };
      }
      // After a few tries keep what they wrote so the customer isn't stuck
      value = answer.slice(0, MAX_ANSWER_CHARS);
    }

    ctx.lastAnswer = value;
    if (value) {
      ctx.vars = { ...ctx.vars, [field.key]: value };
      if (field.saveTo) {
        ctx.lead = { ...ctx.lead, [field.saveTo]: value };
        actions.push({ type: 'saveLead', field: field.saveTo, value });
      }
    }

    if (index + 1 < fields.length) {
      ctx.vars = { ...ctx.vars, [formIndexKey(node.id)]: String(index + 1), [formRetryKey(node.id)]: '0' };
      actions.push({ type: 'send', text: fieldPrompt(fields[index + 1]!) });
      return { actions, status: 'AWAITING', currentNodeId: node.id, vars: ctx.vars };
    }

    ctx.vars = clearFormState(ctx.vars, node.id);
    if (node.data.doneText?.trim()) actions.push({ type: 'send', text: node.data.doneText.trim() });
    return walk(graph, nextEdge(graph, node.id)?.target, ctx, now, actions);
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

/** Continues after a webhook step: "success" exit when it worked, "failed" otherwise. */
export function continueAfterWebhook(
  graph: FlowGraph,
  nodeId: string,
  ok: boolean,
  ctx: FlowContext,
  now = new Date(),
): FlowStepResult {
  const edge = nextEdge(graph, nodeId, ok ? 'success' : 'failed') ?? (ok ? nextEdge(graph, nodeId) : undefined);
  return walk(graph, edge?.target, ctx, now, [], [{ nodeId, handle: ok ? 'success' : 'failed' }]);
}

/**
 * True when a message fires a keyword trigger.
 * exact: the whole message is one of the keywords; contains: a keyword appears as whole words;
 * starts: the message begins with a keyword.
 */
export function matchesTrigger(message: string, trigger: Pick<FlowTriggerDef, 'type' | 'keywords' | 'match'>): boolean {
  if (trigger.type !== 'KEYWORD') return false;
  const text = normalize(message);
  if (!text) return false;
  const keywords = trigger.keywords
    .split(',')
    .map((k) => normalize(k))
    .filter(Boolean);
  switch (trigger.match) {
    case 'exact':
      return keywords.some((k) => text === k);
    case 'starts':
      return keywords.some((k) => text === k || text.startsWith(`${k} `));
    default:
      return text.length <= 300 && keywords.some((k) => ` ${text} `.includes(` ${k} `));
  }
}
