import { z } from 'zod';

/** Lead fields a question can save its answer into. */
export const FLOW_LEAD_FIELDS = ['name', 'city', 'interest', 'budget', 'quantity', 'preferredTime', 'notes'] as const;
export type FlowLeadField = (typeof FLOW_LEAD_FIELDS)[number];

const id = z.string().trim().min(1).max(64);
const position = z.object({ x: z.number().finite(), y: z.number().finite() });
const text = z.string().trim().max(1500);
const variableName = z
  .string()
  .trim()
  .min(1)
  .max(40)
  .regex(/^[a-zA-Z][a-zA-Z0-9_]*$/, 'Use letters, numbers and _ only, starting with a letter.');

export const flowMediaSchema = z.object({
  storageKey: z.string().min(1).max(500),
  mimeType: z.string().min(1).max(120),
  fileName: z.string().trim().min(1).max(200),
});
export type FlowMedia = z.infer<typeof flowMediaSchema>;

export const FORM_FIELD_TYPES = ['text', 'number', 'email', 'phone', 'choice', 'yes_no'] as const;
export type FormFieldType = (typeof FORM_FIELD_TYPES)[number];

export const formFieldSchema = z.object({
  id,
  /** The question the customer sees, e.g. "What's your email?" */
  label: z.string().trim().min(1).max(300),
  /** Name used in webhooks and conditions, e.g. "email". */
  key: variableName,
  type: z.enum(FORM_FIELD_TYPES),
  required: z.boolean().default(true),
  options: z.array(z.string().trim().min(1).max(80)).max(10).optional(),
  /** Also save the answer on the customer's lead. */
  saveTo: z.enum(FLOW_LEAD_FIELDS).nullable().optional(),
});
export type FormField = z.infer<typeof formFieldSchema>;

const httpPair = z.object({ key: z.string().trim().min(1).max(100), value: z.string().max(1000) });

export const flowNodeSchema = z.discriminatedUnion('type', [
  z.object({ id, type: z.literal('start'), position, data: z.object({}).passthrough() }),
  z.object({
    id,
    type: z.literal('message'),
    position,
    data: z.object({ text, media: flowMediaSchema.nullable().optional() }),
  }),
  z.object({
    id,
    type: z.literal('menu'),
    position,
    data: z.object({
      text,
      options: z
        .array(z.object({ id, label: z.string().trim().min(1).max(80) }))
        .min(1)
        .max(10),
    }),
  }),
  z.object({
    id,
    type: z.literal('question'),
    position,
    data: z.object({
      text: text.min(1),
      saveTo: z.enum([...FLOW_LEAD_FIELDS, 'variable']),
      variable: variableName.optional(),
    }),
  }),
  z.object({
    id,
    type: z.literal('condition'),
    position,
    data: z.object({
      field: z.enum([...FLOW_LEAD_FIELDS, 'variable', 'lastAnswer', 'tag']),
      variable: variableName.optional(),
      operator: z.enum(['contains', 'equals', 'is_empty', 'not_empty']),
      value: z.string().trim().max(200).default(''),
    }),
  }),
  z.object({ id, type: z.literal('tag'), position, data: z.object({ tag: z.string().trim().min(1).max(40) }) }),
  z.object({
    id,
    type: z.literal('wait'),
    position,
    data: z.object({
      amount: z.number().int().min(1).max(10_000),
      unit: z.enum(['minutes', 'hours', 'days']),
      cancelOnReply: z.boolean().default(true),
    }),
  }),
  z.object({
    id,
    type: z.literal('form'),
    position,
    data: z.object({
      intro: text.optional(),
      fields: z.array(formFieldSchema).min(1).max(20),
      doneText: text.optional(),
    }),
  }),
  z.object({
    id,
    type: z.literal('webhook'),
    position,
    data: z.object({
      method: z.enum(['POST', 'PUT', 'GET']),
      url: z.string().trim().max(500),
      headers: z.array(httpPair).max(10).default([]),
      body: z.array(httpPair).max(40).default([]),
      /** Send every saved answer plus the customer's phone and name. */
      includeAll: z.boolean().default(true),
    }),
  }),
  z.object({ id, type: z.literal('handoff'), position, data: z.object({ text: text.optional() }) }),
  z.object({ id, type: z.literal('ai'), position, data: z.object({}).passthrough() }),
]);
export type FlowNode = z.infer<typeof flowNodeSchema>;
export type FlowNodeType = FlowNode['type'];

export const flowEdgeSchema = z.object({
  id,
  source: id,
  target: id,
  /** Menu option id, or 'yes' / 'no' for conditions. Empty for the single "next" exit. */
  sourceHandle: z.string().max(64).nullable().optional(),
});
export type FlowEdge = z.infer<typeof flowEdgeSchema>;

export const flowGraphSchema = z
  .object({
    nodes: z.array(flowNodeSchema).min(1).max(150),
    edges: z.array(flowEdgeSchema).max(400),
  })
  .superRefine((g, ctx) => {
    const ids = new Set<string>();
    for (const n of g.nodes) {
      if (ids.has(n.id)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Duplicate step id ${n.id}` });
      ids.add(n.id);
      if (n.type === 'form') {
        const keys = n.data.fields.map((f) => f.key);
        if (new Set(keys).size !== keys.length) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Each form field needs its own name.' });
        }
        if (n.data.fields.some((f) => f.type === 'choice' && (f.options?.length ?? 0) < 2)) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'A choice field needs at least two options.' });
        }
      }
      if (n.type === 'webhook' && !/^https:\/\/[^\s]+$/i.test(n.data.url)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'A webhook needs an https:// address.' });
      }
      if (n.type === 'question' && n.data.saveTo === 'variable' && !n.data.variable) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'A question that saves to a custom field needs a field name.' });
      }
    }
    if (g.nodes.filter((n) => n.type === 'start').length !== 1) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'A flow needs exactly one Start step.' });
    }
    for (const e of g.edges) {
      if (!ids.has(e.source) || !ids.has(e.target)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'A connection points to a step that no longer exists.' });
        break;
      }
    }
  });
export type FlowGraph = z.infer<typeof flowGraphSchema>;

export const FLOW_TRIGGERS = ['NEW_CUSTOMER', 'KEYWORD'] as const;
export type FlowTrigger = (typeof FLOW_TRIGGERS)[number];

export const saveFlowSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    enabled: z.boolean().default(false),
    trigger: z.enum(FLOW_TRIGGERS),
    keywords: z.string().trim().max(500).nullable().optional(),
    graph: flowGraphSchema,
  })
  .refine((f) => f.trigger !== 'KEYWORD' || !!f.keywords?.trim(), {
    message: 'Add at least one keyword, like "menu".',
    path: ['keywords'],
  });
export type SaveFlowInput = z.infer<typeof saveFlowSchema>;

export const toggleFlowSchema = z.object({ enabled: z.boolean() });

export const testWebhookSchema = z.object({
  method: z.enum(['POST', 'PUT', 'GET']),
  url: z.string().trim().max(500),
  headers: z.array(httpPair).max(10).default([]),
  body: z.array(httpPair).max(40).default([]),
  includeAll: z.boolean().default(true),
});
export type TestWebhookInput = z.infer<typeof testWebhookSchema>;

export interface TestWebhookResultDto {
  ok: boolean;
  status: number | null;
  message: string;
  sent: Record<string, string>;
}

export interface FlowSummaryDto {
  id: string;
  name: string;
  enabled: boolean;
  trigger: FlowTrigger;
  keywords: string | null;
  runsCount: number;
  stepsCount: number;
  updatedAt: string;
}

export interface FlowDto extends FlowSummaryDto {
  graph: FlowGraph;
}

/** A new flow starts with a greeting menu so owners have something to edit. */
export function starterFlowGraph(): FlowGraph {
  return {
    nodes: [
      { id: 'start', type: 'start', position: { x: 0, y: 120 }, data: {} },
      {
        id: 'menu1',
        type: 'menu',
        position: { x: 300, y: 60 },
        data: {
          text: 'Hi! How can we help you today?',
          options: [
            { id: 'o1', label: 'Prices' },
            { id: 'o2', label: 'Place an order' },
            { id: 'o3', label: 'Talk to our team' },
          ],
        },
      },
      { id: 'ai1', type: 'ai', position: { x: 680, y: 0 }, data: {} },
      { id: 'q1', type: 'question', position: { x: 680, y: 150 }, data: { text: 'Great! What is your name?', saveTo: 'name' } },
      { id: 'h1', type: 'handoff', position: { x: 680, y: 330 }, data: { text: 'Sure, our team will reply here shortly.' } },
      { id: 'ai2', type: 'ai', position: { x: 1020, y: 150 }, data: {} },
    ],
    edges: [
      { id: 'e1', source: 'start', target: 'menu1', sourceHandle: null },
      { id: 'e2', source: 'menu1', target: 'ai1', sourceHandle: 'o1' },
      { id: 'e3', source: 'menu1', target: 'q1', sourceHandle: 'o2' },
      { id: 'e4', source: 'menu1', target: 'h1', sourceHandle: 'o3' },
      { id: 'e5', source: 'q1', target: 'ai2', sourceHandle: null },
    ],
  };
}
