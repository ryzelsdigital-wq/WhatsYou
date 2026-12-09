/** JSON Schemas and descriptions for the tools Claude sees through MCP. */

type JsonSchema = Record<string, unknown>;

export interface McpToolDef {
  name: string;
  title: string;
  description: string;
  inputSchema: JsonSchema;
  /** read: any token; write: tokens with full access; chats: tokens allowed to read and send chats */
  scope: 'read' | 'write' | 'chats';
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean; idempotentHint?: boolean; openWorldHint?: boolean };
}

const obj = (properties: Record<string, JsonSchema> = {}, required: string[] = []): JsonSchema => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});
const str = (description: string, extra: JsonSchema = {}): JsonSchema => ({ type: 'string', description, ...extra });
const bool = (description: string): JsonSchema => ({ type: 'boolean', description });
const int = (description: string, min?: number, max?: number): JsonSchema => ({ type: 'integer', description, minimum: min, maximum: max });
const ID = str('The id returned by a list tool.');

const READ = { readOnlyHint: true, openWorldHint: false };
const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };
const DESTRUCTIVE = { readOnlyHint: false, destructiveHint: true, openWorldHint: false };

export const FLOW_GUIDE = `# How flows work

A flow is a scripted WhatsApp conversation. It has triggers (when it starts) and a graph (the steps).

## Triggers
- KEYWORD: starts when the message matches keywords. keywords is comma separated; match is exact | contains | starts.
- NEW_CUSTOMER: starts on a customer's first ever message (only one flow can use it).
- GENERAL: starts when a customer sends a general opener like "hi" or "salam" that no other flow handled. Specific questions still go to the AI assistant (only one flow can use it).
Each trigger: { "id": "t1", "type": "KEYWORD", "keywords": "menu, start", "match": "exact" }.

## Graph
{ "nodes": [...], "edges": [...] }. Exactly one "start" node. Every node: { id, type, position: {x, y}, data }.
Lay nodes out left to right, about 320px apart on x.

Node types and their data:
- start: {}
- message: { text }  (WhatsApp formatting: *bold*, _italic_; {{name}} fills the customer's name)
- menu: { text, options: [{ id, label }] }  (1-10 options; connect each option with an edge whose sourceHandle is the option id)
- question: { text, saveTo: name|city|interest|budget|quantity|preferredTime|notes|variable, variable? }
- form: { intro?, fields: [{ id, label, key, type: text|number|email|phone|choice|yes_no, required, options?, saveTo? }], doneText? }
- condition: { field: name|city|interest|budget|quantity|preferredTime|notes|variable|lastAnswer|tag, variable?, operator: contains|equals|is_empty|not_empty, value }  (exits: sourceHandle "yes" and "no")
- tag: { tag }
- actions: { actions: [ {type:"addTag",tag} | {type:"removeTag",tag} | {type:"setField",field,variable?,value} | {type:"setStage",stage:NEW|INTERESTED|FOLLOW_UP|CONVERTED|LOST} | {type:"notifyTeam",text} ] }
- wait: { amount, unit: minutes|hours|days, cancelOnReply }
- webhook: { method: POST|PUT|GET, url (https), headers: [{key,value}], body: [{key,value}], includeAll }
- randomizer: { branches: [{ id, label, weight }] }  (2-6 branches; sourceHandle is the branch id)
- startFlow: { flowId }
- handoff: { text? }  (passes the chat to the team)
- ai: {}  (lets the AI assistant take over from here)
- comment: { text, color: yellow|blue|green|pink }  (a sticky note; not connected)

Edges: { id, source, target, sourceHandle? }. Leave sourceHandle empty for the single "next" exit.

## Working safely
1. flows_create makes a flow (switched off). 2. flows_save_draft saves the graph and triggers as a draft.
3. flows_simulate tries it without sending anything. 4. flows_publish makes the draft live. 5. flows_set_enabled turns it on.
Read an existing flow with flows_get first if you are changing one.`;

const triggersSchema: JsonSchema = {
  type: 'array',
  description: 'When the flow starts. See flows_guide.',
  items: {
    type: 'object',
    properties: {
      id: str('Short unique id, e.g. "t1".'),
      type: { type: 'string', enum: ['KEYWORD', 'NEW_CUSTOMER', 'GENERAL'] },
      keywords: str('Comma separated words (KEYWORD only).'),
      match: { type: 'string', enum: ['exact', 'contains', 'starts'] },
    },
    required: ['id', 'type'],
  },
};
const graphSchema: JsonSchema = {
  type: 'object',
  description: 'The steps. Call flows_guide for the format.',
  properties: { nodes: { type: 'array', items: { type: 'object' } }, edges: { type: 'array', items: { type: 'object' } } },
  required: ['nodes', 'edges'],
};

export const MCP_TOOLS: McpToolDef[] = [
  // ----- Workspace -----
  {
    name: 'workspace_info',
    title: 'Workspace info',
    description: 'The business name, plan, usage this month, WhatsApp status and how many documents, FAQs, flows and contacts there are. Start here.',
    inputSchema: obj(),
    scope: 'read',
    annotations: READ,
  },

  // ----- Knowledge -----
  {
    name: 'knowledge_list',
    title: 'List knowledge',
    description: 'Documents and websites the assistant answers from, with their status.',
    inputSchema: obj(),
    scope: 'read',
    annotations: READ,
  },
  {
    name: 'knowledge_add_text',
    title: 'Add knowledge text',
    description:
      'Adds text to the knowledge base as a document (products, prices, policies, FAQs). Plain text or Markdown. It is read and indexed in the background; check knowledge_list for READY.',
    inputSchema: obj({ title: str('Document title.', { maxLength: 120 }), content: str('The text, up to about 2 MB.') }, ['title', 'content']),
    scope: 'write',
    annotations: WRITE,
  },
  {
    name: 'knowledge_add_url',
    title: 'Add a website',
    description: 'Reads a public web page (or the whole site through its sitemap) into the knowledge base.',
    inputSchema: obj(
      {
        url: str('https:// address.'),
        title: str('Optional title.'),
        crawlSitemap: bool('Also read the pages listed in the site map.'),
        maxPages: int('Most pages to read (1-50).', 1, 50),
      },
      ['url'],
    ),
    scope: 'write',
    annotations: { ...WRITE, openWorldHint: true },
  },
  {
    name: 'knowledge_reindex',
    title: 'Re-read a document',
    description: 'Reads a document or website again, e.g. after the site changed.',
    inputSchema: obj({ id: ID }, ['id']),
    scope: 'write',
    annotations: WRITE,
  },
  {
    name: 'knowledge_delete',
    title: 'Delete a document',
    description: 'Removes a document and everything learned from it.',
    inputSchema: obj({ id: ID }, ['id']),
    scope: 'write',
    annotations: DESTRUCTIVE,
  },
  {
    name: 'assistant_test',
    title: 'Ask the assistant',
    description: 'Asks the AI assistant a question the way a customer would and returns its reply and the sources it used. Nothing is sent on WhatsApp.',
    inputSchema: obj({ question: str('What a customer might ask.') }, ['question']),
    scope: 'read',
    annotations: READ,
  },

  // ----- FAQs and improvements -----
  {
    name: 'faqs_list',
    title: 'List FAQs',
    description: 'Questions with fixed answers the assistant uses word for word.',
    inputSchema: obj(),
    scope: 'read',
    annotations: READ,
  },
  {
    name: 'faqs_create',
    title: 'Add an FAQ',
    description: 'Adds a question and its answer.',
    inputSchema: obj({ question: str('The question.'), answer: str('The answer.') }, ['question', 'answer']),
    scope: 'write',
    annotations: WRITE,
  },
  {
    name: 'faqs_update',
    title: 'Edit an FAQ',
    description: 'Changes a question or answer.',
    inputSchema: obj({ id: ID, question: str('The question.'), answer: str('The answer.') }, ['id', 'question', 'answer']),
    scope: 'write',
    annotations: WRITE,
  },
  {
    name: 'faqs_delete',
    title: 'Delete an FAQ',
    description: 'Removes an FAQ.',
    inputSchema: obj({ id: ID }, ['id']),
    scope: 'write',
    annotations: DESTRUCTIVE,
  },
  {
    name: 'improvements_list',
    title: 'List improvements',
    description: 'Other names customers use for things (ALIAS) and extra instructions (NOTE) for the assistant.',
    inputSchema: obj(),
    scope: 'read',
    annotations: READ,
  },
  {
    name: 'improvements_create',
    title: 'Add an improvement',
    description:
      'ALIAS: phrase = what customers say (comma separated), text = what they mean. NOTE: text = an instruction, e.g. "Always mention free delivery in Lahore".',
    inputSchema: obj(
      { kind: { type: 'string', enum: ['ALIAS', 'NOTE'] }, phrase: str('ALIAS only.'), text: str('Meaning or instruction.'), enabled: bool('On by default.') },
      ['kind', 'text'],
    ),
    scope: 'write',
    annotations: WRITE,
  },
  {
    name: 'improvements_update',
    title: 'Edit an improvement',
    description: 'Changes an improvement or switches it on or off.',
    inputSchema: obj(
      { id: ID, kind: { type: 'string', enum: ['ALIAS', 'NOTE'] }, phrase: str('ALIAS only.'), text: str('Meaning or instruction.'), enabled: bool('On or off.') },
      ['id', 'kind', 'text'],
    ),
    scope: 'write',
    annotations: WRITE,
  },
  {
    name: 'improvements_delete',
    title: 'Delete an improvement',
    description: 'Removes an improvement.',
    inputSchema: obj({ id: ID }, ['id']),
    scope: 'write',
    annotations: DESTRUCTIVE,
  },

  // ----- Assistant settings -----
  {
    name: 'assistant_settings_get',
    title: 'Assistant settings',
    description: 'Name, tone, goals, instructions, business hours, alerts and topic protection.',
    inputSchema: obj(),
    scope: 'read',
    annotations: READ,
  },
  {
    name: 'assistant_settings_update',
    title: 'Change assistant settings',
    description: 'Changes only the fields you pass. AI provider and keys can only be changed in the app.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        agentName: str('The assistant’s name.'),
        primaryGoal: str('What it should try to achieve.'),
        tone: str('e.g. "friendly and short".'),
        emojiPolicy: str('e.g. "at most one emoji".'),
        botDisclosureLine: str('How it says it is an assistant.'),
        closingInstructions: str('How to end or move toward a sale.'),
        discountRules: str('What it may say about discounts.'),
        contactInfo: { type: ['string', 'null'], description: 'Contact details to share.' },
        customInstructions: { type: ['string', 'null'], description: 'Extra instructions.' },
        fallbackMessage: str('Reply when it can’t answer.'),
        autoReplyEnabled: bool('Reply automatically on WhatsApp.'),
        businessHoursEnabled: bool('Use business hours.'),
        timezone: str('IANA time zone, e.g. Asia/Karachi.'),
        awayMessage: str('Reply outside business hours.'),
        ownerAlertPhone: { type: ['string', 'null'], description: 'WhatsApp number that gets handoff alerts, with country code.' },
        dailySummaryEnabled: bool('Send a daily summary.'),
        dailySummaryTime: str('HH:MM, 24 hour.'),
        guardEnabled: bool('Keep the assistant on the business’s topics.'),
        guardStrictness: { type: 'string', enum: ['strict', 'relaxed'] },
        guardAllowedTopics: { type: ['string', 'null'], description: 'Topics it may talk about.' },
        guardAvoidTopics: { type: ['string', 'null'], description: 'Topics to avoid.' },
        guardOffTopicReply: { type: ['string', 'null'], description: 'Reply to off-topic messages.' },
      },
    },
    scope: 'write',
    annotations: { ...WRITE, idempotentHint: true },
  },
  {
    name: 'handoffs_list',
    title: 'Handoff log',
    description: 'When and why chats were passed to the team (the assistant could not answer, the customer asked for a person, etc.). Use it to find what knowledge is missing.',
    inputSchema: obj({
      kind: { type: 'string', description: 'Only one kind.', enum: ['LOW_CONFIDENCE', 'AI_HANDOFF', 'NO_ANSWER', 'VOICE_NOTE', 'MEDIA', 'FLOW', 'FLOW_TIMER', 'TEAM'] },
      limit: int('How many (1-100).', 1, 100),
      cursor: str('From the previous page.'),
    }),
    scope: 'read',
    annotations: READ,
  },

  // ----- Flows -----
  {
    name: 'flows_guide',
    title: 'How to build flows',
    description: 'The flow format: triggers, step types and how to connect them. Read before building or changing a flow.',
    inputSchema: obj(),
    scope: 'read',
    annotations: READ,
  },
  {
    name: 'flows_list',
    title: 'List flows',
    description: 'All flows with their triggers, whether they are on and how often they ran.',
    inputSchema: obj({ search: str('Name contains.') }),
    scope: 'read',
    annotations: READ,
  },
  {
    name: 'flows_get',
    title: 'Get a flow',
    description: 'A flow’s triggers and steps (the draft if there is one).',
    inputSchema: obj({ id: ID }, ['id']),
    scope: 'read',
    annotations: READ,
  },
  {
    name: 'flows_create',
    title: 'Create a flow',
    description: 'Creates a flow, switched off. Then use flows_save_draft to give it steps.',
    inputSchema: obj({ name: str('Flow name.'), starter: bool('Start from the sample menu (default false).') }, ['name']),
    scope: 'write',
    annotations: WRITE,
  },
  {
    name: 'flows_save_draft',
    title: 'Save flow draft',
    description: 'Saves name, triggers and steps as a draft. Customers keep getting the published version until flows_publish.',
    inputSchema: obj({ id: ID, name: str('Flow name.'), triggers: triggersSchema, graph: graphSchema }, ['id', 'name', 'graph']),
    scope: 'write',
    annotations: { ...WRITE, idempotentHint: true },
  },
  {
    name: 'flows_simulate',
    title: 'Try a flow',
    description:
      'Runs steps without sending anything. Call with the graph and no input to see the first messages; then pass the returned state and the customer’s reply as input to continue.',
    inputSchema: obj({ graph: graphSchema, state: { type: 'object', description: 'From the previous call.' }, input: str('The customer’s reply.') }, ['graph']),
    scope: 'read',
    annotations: READ,
  },
  {
    name: 'flows_publish',
    title: 'Publish a flow',
    description: 'Makes the saved draft live.',
    inputSchema: obj({ id: ID }, ['id']),
    scope: 'write',
    annotations: WRITE,
  },
  {
    name: 'flows_set_enabled',
    title: 'Turn a flow on or off',
    description: 'Switches whether a published flow runs.',
    inputSchema: obj({ id: ID, enabled: bool('On or off.') }, ['id', 'enabled']),
    scope: 'write',
    annotations: { ...WRITE, idempotentHint: true },
  },
  {
    name: 'flows_trash',
    title: 'Move a flow to trash',
    description: 'Moves a flow to the trash. It can be restored in the app.',
    inputSchema: obj({ id: ID }, ['id']),
    scope: 'write',
    annotations: DESTRUCTIVE,
  },

  // ----- Contacts -----
  {
    name: 'contacts_list',
    title: 'List contacts',
    description: 'Customers with their tags and stage.',
    inputSchema: obj({
      search: str('Name or number contains.'),
      tag: str('Has this tag.'),
      stage: { type: 'string', enum: ['NEW', 'INTERESTED', 'FOLLOW_UP', 'CONVERTED', 'LOST'] },
      page: int('Page, from 1.', 1),
      pageSize: int('10-100.', 10, 100),
    }),
    scope: 'read',
    annotations: READ,
  },
  {
    name: 'contacts_get',
    title: 'Get a contact',
    description: 'One customer’s details, tags, stage and notes.',
    inputSchema: obj({ id: ID }, ['id']),
    scope: 'read',
    annotations: READ,
  },
  {
    name: 'contacts_update',
    title: 'Update a contact',
    description: 'Changes name, tags (replaces the list), city, interest, budget, notes or stage.',
    inputSchema: obj(
      {
        id: ID,
        name: { type: ['string', 'null'] },
        tags: { type: 'array', items: { type: 'string' } },
        city: { type: ['string', 'null'] },
        interest: { type: ['string', 'null'] },
        budget: { type: ['string', 'null'] },
        notes: { type: ['string', 'null'] },
        status: { type: 'string', enum: ['NEW', 'INTERESTED', 'FOLLOW_UP', 'CONVERTED', 'LOST'] },
      },
      ['id'],
    ),
    scope: 'write',
    annotations: { ...WRITE, idempotentHint: true },
  },

  // ----- Inbox (needs the chats permission) -----
  {
    name: 'inbox_list',
    title: 'List chats',
    description: 'Recent WhatsApp chats. Needs a token with chat access.',
    inputSchema: obj({
      view: { type: 'string', enum: ['all', 'needs_you', 'mine', 'unassigned', 'unread', 'ai', 'closed'] },
      search: str('Name or number contains.'),
      limit: int('1-100.', 1, 100),
    }),
    scope: 'chats',
    annotations: READ,
  },
  {
    name: 'inbox_get',
    title: 'Read a chat',
    description: 'The messages in one chat. Needs a token with chat access.',
    inputSchema: obj({ id: ID }, ['id']),
    scope: 'chats',
    annotations: READ,
  },
  {
    name: 'inbox_reply',
    title: 'Send a reply',
    description: 'Sends a WhatsApp message to the customer as the team and pauses the assistant for this chat. Only send what the user asked you to send.',
    inputSchema: obj({ id: ID, text: str('The message.') }, ['id', 'text']),
    scope: 'chats',
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  },
  {
    name: 'inbox_resume_ai',
    title: 'Give a chat back to the assistant',
    description: 'Lets the AI assistant reply in this chat again.',
    inputSchema: obj({ id: ID }, ['id']),
    scope: 'chats',
    annotations: WRITE,
  },
];
