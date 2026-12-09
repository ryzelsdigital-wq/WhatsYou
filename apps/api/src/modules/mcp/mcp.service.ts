import { HttpException, Inject, Injectable, Logger } from '@nestjs/common';
import { requireTenantId } from '@replymate/database';
import {
  ASSISTANT_FAQ_FILE_NAME,
  assistantFaqInputSchema,
  assistantImprovementInputSchema,
  createFlowSchema,
  inboxQuerySchema,
  ingestUrlSchema,
  listContactsQuerySchema,
  listHandoffLogsQuerySchema,
  saveFlowSchema,
  sendInboxReplySchema,
  simulateFlowSchema,
  testBotInputSchema,
  updateAiSettingsSchema,
  updateContactSchema,
} from '@replymate/shared';
import { z, ZodError } from 'zod';
import type { ApiTokenContext } from '../../common/decorators/api-token.decorator';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { PrismaService } from '../../prisma/prisma.module';
import { AssistantDebugService } from '../assistant-debug/assistant-debug.service';
import { ContactsService } from '../contacts/contacts.service';
import { FlowsService } from '../flows/flows.service';
import { InboxService } from '../inbox/inbox.service';
import { AssistantTrainingService } from '../knowledge-base/assistant-training.service';
import { KnowledgeBaseService } from '../knowledge-base/knowledge-base.service';
import { UsageService } from '../usage/usage.service';
import { FLOW_GUIDE, MCP_TOOLS, type McpToolDef } from './mcp.tools';

export const MCP_PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

type JsonRpcResponse =
  | { jsonrpc: '2.0'; id: string | number | null; result: unknown }
  | { jsonrpc: '2.0'; id: string | number | null; error: { code: number; message: string } };

/** Settings Claude may change. Provider, model and keys stay in the app. */
const SAFE_SETTINGS = updateAiSettingsSchema.pick({
  agentName: true,
  primaryGoal: true,
  tone: true,
  emojiPolicy: true,
  botDisclosureLine: true,
  closingInstructions: true,
  discountRules: true,
  contactInfo: true,
  customInstructions: true,
  fallbackMessage: true,
  autoReplyEnabled: true,
  businessHoursEnabled: true,
  timezone: true,
  awayMessage: true,
  ownerAlertPhone: true,
  dailySummaryEnabled: true,
  dailySummaryTime: true,
  guardEnabled: true,
  guardStrictness: true,
  guardAllowedTopics: true,
  guardAvoidTopics: true,
  guardOffTopicReply: true,
}).strict();

const idArg = z.object({ id: z.string().min(1).max(64) });

class ToolError extends Error {}

@Injectable()
export class McpService {
  private readonly logger = new Logger('MCP');

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(KnowledgeBaseService) private readonly knowledge: KnowledgeBaseService,
    @Inject(AssistantTrainingService) private readonly training: AssistantTrainingService,
    @Inject(FlowsService) private readonly flows: FlowsService,
    @Inject(ContactsService) private readonly contacts: ContactsService,
    @Inject(InboxService) private readonly inbox: InboxService,
    @Inject(AssistantDebugService) private readonly debug: AssistantDebugService,
    @Inject(UsageService) private readonly usage: UsageService,
  ) {}

  async handle(body: unknown, actor: AuthenticatedUser, token: ApiTokenContext): Promise<JsonRpcResponse | JsonRpcResponse[] | null> {
    if (Array.isArray(body)) {
      const out = (await Promise.all(body.map((m) => this.handleOne(m as JsonRpcRequest, actor, token)))).filter(
        (r): r is JsonRpcResponse => r !== null,
      );
      return out.length ? out : null;
    }
    return this.handleOne(body as JsonRpcRequest, actor, token);
  }

  private async handleOne(msg: JsonRpcRequest, actor: AuthenticatedUser, token: ApiTokenContext): Promise<JsonRpcResponse | null> {
    const id = msg?.id ?? null;
    const isNotification = msg?.id === undefined;
    if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
      return { jsonrpc: '2.0', id, error: { code: -32600, message: 'Invalid request.' } };
    }
    try {
      switch (msg.method) {
        case 'initialize': {
          const asked = typeof msg.params?.protocolVersion === 'string' ? msg.params.protocolVersion : '';
          const workspace = await this.prisma.raw.tenant.findUnique({ where: { id: requireTenantId() }, select: { businessName: true } });
          return {
            jsonrpc: '2.0',
            id,
            result: {
              protocolVersion: MCP_PROTOCOL_VERSIONS.includes(asked) ? asked : MCP_PROTOCOL_VERSIONS[0],
              capabilities: { tools: { listChanged: false } },
              serverInfo: { name: 'ryzels', title: 'Ryzels WhatsApp assistant', version: '1.0.0' },
              instructions:
                `You are connected to the Ryzels WhatsApp AI assistant for "${workspace?.businessName ?? 'this business'}". ` +
                'Call workspace_info first. Use knowledge_* to teach the assistant, faqs_* and improvements_* for fixed answers and other names customers use, ' +
                'and flows_guide before building flows. Test changes with assistant_test or flows_simulate. Never send WhatsApp messages unless the user asks.',
            },
          };
        }
        case 'notifications/initialized':
        case 'notifications/cancelled':
          return null;
        case 'ping':
          return { jsonrpc: '2.0', id, result: {} };
        case 'tools/list':
          return { jsonrpc: '2.0', id, result: { tools: this.visibleTools(token).map(({ scope: _s, ...t }) => t) } };
        case 'tools/call':
          return { jsonrpc: '2.0', id, result: await this.callTool(msg.params ?? {}, actor, token) };
        default:
          if (isNotification) return null;
          return { jsonrpc: '2.0', id, error: { code: -32601, message: `Unknown method ${msg.method}.` } };
      }
    } catch (err) {
      this.logger.warn(`MCP ${msg.method} failed: ${err instanceof Error ? err.message : String(err)}`);
      return { jsonrpc: '2.0', id, error: { code: -32603, message: 'Something went wrong. Try again.' } };
    }
  }

  private visibleTools(token: ApiTokenContext): McpToolDef[] {
    return MCP_TOOLS.filter((t) => token.scopes.includes(t.scope));
  }

  private async callTool(params: Record<string, unknown>, actor: AuthenticatedUser, token: ApiTokenContext) {
    const name = typeof params.name === 'string' ? params.name : '';
    const args = (params.arguments && typeof params.arguments === 'object' ? params.arguments : {}) as Record<string, unknown>;
    const tool = MCP_TOOLS.find((t) => t.name === name);
    if (!tool) return toolError(`There is no tool called "${name}".`);
    if (!token.scopes.includes(tool.scope)) {
      return toolError(
        tool.scope === 'chats'
          ? 'This token can’t read or send chats. Create a token with chat access in Settings → Developers.'
          : 'This token is read only. Create a token with full access in Settings → Developers.',
      );
    }
    try {
      const result = await this.run(name, args, actor);
      return { content: [{ type: 'text', text: typeof result === 'string' ? result : JSON.stringify(result, null, 2) }] };
    } catch (err) {
      if (err instanceof ZodError) {
        return toolError(`Check the input: ${err.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; ')}`);
      }
      if (err instanceof HttpException) {
        const res = err.getResponse();
        const message = typeof res === 'string' ? res : ((res as { message?: string | string[] }).message ?? err.message);
        return toolError(Array.isArray(message) ? message.join('; ') : String(message));
      }
      if (err instanceof ToolError) return toolError(err.message);
      this.logger.warn(`MCP tool ${name} failed: ${err instanceof Error ? err.message : String(err)}`);
      return toolError('Something went wrong. Try again.');
    }
  }

  private async run(name: string, a: Record<string, unknown>, actor: AuthenticatedUser): Promise<unknown> {
    switch (name) {
      case 'workspace_info':
        return this.workspaceInfo();

      // Knowledge
      case 'knowledge_list':
        return (await this.knowledge.listDocuments())
          .filter((d) => d.fileName !== ASSISTANT_FAQ_FILE_NAME)
          .map((d) => ({
            id: d.id,
            title: d.title,
            type: d.sourceType,
            status: d.status,
            chunks: d.chunkCount,
            url: d.sourceUrl ?? undefined,
            error: d.errorMessage ?? undefined,
            processedAt: d.processedAt,
          }));
      case 'knowledge_add_text': {
        const { title, content } = z.object({ title: z.string().trim().min(2).max(120), content: z.string().min(20).max(2_000_000) }).parse(a);
        const safe = title.replace(/[^\p{L}\p{N} _-]+/gu, '').trim().slice(0, 80) || 'knowledge';
        const buffer = Buffer.from(content, 'utf8');
        return this.knowledge.uploadDocument(actor, { originalname: `${safe}.txt`, mimetype: 'text/plain', size: buffer.length, buffer }, title);
      }
      case 'knowledge_add_url':
        return this.knowledge.ingestUrl(actor, ingestUrlSchema.parse(a));
      case 'knowledge_reindex':
        return this.knowledge.reindexDocument(idArg.parse(a).id);
      case 'knowledge_delete':
        return this.knowledge.deleteDocument(actor, idArg.parse(a).id);
      case 'assistant_test':
        return this.knowledge.testBot(testBotInputSchema.parse(a));

      // FAQs and improvements
      case 'faqs_list':
        return this.training.listFaqs();
      case 'faqs_create':
        return this.training.createFaq(actor, assistantFaqInputSchema.parse(a));
      case 'faqs_update': {
        const { id, ...rest } = a;
        return this.training.updateFaq(actor, idArg.parse({ id }).id, assistantFaqInputSchema.parse(rest));
      }
      case 'faqs_delete':
        return this.training.deleteFaq(actor, idArg.parse(a).id);
      case 'improvements_list':
        return this.training.listImprovements();
      case 'improvements_create':
        return this.training.createImprovement(assistantImprovementInputSchema.parse(a));
      case 'improvements_update': {
        const { id, ...rest } = a;
        return this.training.updateImprovement(idArg.parse({ id }).id, assistantImprovementInputSchema.parse(rest));
      }
      case 'improvements_delete':
        return this.training.deleteImprovement(idArg.parse(a).id);

      // Assistant settings
      case 'assistant_settings_get': {
        const s = (await this.knowledge.getAiSettings()) as unknown as Record<string, unknown>;
        const out: Record<string, unknown> = {};
        for (const k of Object.keys(SAFE_SETTINGS.shape)) if (k in s) out[k] = s[k];
        return { ...out, provider: s.provider, chatModel: s.chatModel };
      }
      case 'assistant_settings_update':
        await this.knowledge.updateAiSettings(actor, SAFE_SETTINGS.parse(a));
        return { updated: true };
      case 'handoffs_list':
        return this.debug.handoffs(listHandoffLogsQuerySchema.parse(a));

      // Flows
      case 'flows_guide':
        return FLOW_GUIDE;
      case 'flows_list':
        return this.flows.list({ search: typeof a.search === 'string' ? a.search.slice(0, 100) : undefined });
      case 'flows_get':
        return this.flows.get(idArg.parse(a).id);
      case 'flows_create': {
        const input = createFlowSchema.parse({ name: a.name, starter: a.starter === true });
        return this.flows.create(input);
      }
      case 'flows_save_draft': {
        const { id, ...rest } = a;
        return this.flows.saveDraft(idArg.parse({ id }).id, saveFlowSchema.parse(rest));
      }
      case 'flows_simulate':
        return this.flows.simulate(simulateFlowSchema.parse(a));
      case 'flows_publish':
        return this.flows.publish(idArg.parse(a).id);
      case 'flows_set_enabled': {
        const { id, enabled } = idArg.extend({ enabled: z.boolean() }).parse(a);
        return this.flows.setEnabled(id, enabled);
      }
      case 'flows_trash':
        return this.flows.trash(idArg.parse(a).id);

      // Contacts
      case 'contacts_list':
        return this.contacts.list(listContactsQuerySchema.parse(a));
      case 'contacts_get':
        return this.contacts.get(idArg.parse(a).id);
      case 'contacts_update': {
        const { id, ...rest } = a;
        return this.contacts.update(idArg.parse({ id }).id, updateContactSchema.parse(rest));
      }

      // Inbox
      case 'inbox_list':
        return this.inbox.listConversations(inboxQuerySchema.parse(a), actor.id);
      case 'inbox_get':
        return this.inbox.getConversation(idArg.parse(a).id);
      case 'inbox_reply': {
        const { id, ...rest } = a;
        return this.inbox.sendHumanReply(actor, idArg.parse({ id }).id, sendInboxReplySchema.parse(rest));
      }
      case 'inbox_resume_ai':
        return this.inbox.resumeAi(actor, idArg.parse(a).id);
    }
    throw new ToolError(`There is no tool called "${name}".`);
  }

  private async workspaceInfo() {
    const tenantId = requireTenantId();
    const [tenant, summary, session, faqs, flows, contacts] = await Promise.all([
      this.prisma.raw.tenant.findUniqueOrThrow({ where: { id: tenantId }, include: { plan: true } }),
      this.usage.getTenantUsageSummary(tenantId),
      this.prisma.raw.whatsAppSession.findFirst({ where: { tenantId }, orderBy: { updatedAt: 'desc' }, select: { status: true, phoneNumber: true } }),
      this.prisma.scoped.assistantFaq.count(),
      this.prisma.scoped.flow.count({ where: { deletedAt: null } }),
      this.prisma.scoped.lead.count(),
    ]);
    return {
      businessName: tenant.businessName,
      timezone: tenant.timezone,
      status: tenant.status,
      trialEndsAt: tenant.trialEndsAt?.toISOString() ?? null,
      plan: tenant.plan.name,
      usage: {
        aiRepliesThisMonth: summary.usage.aiRepliesUsed,
        aiRepliesLimit: summary.limits.monthlyReplies,
        documents: summary.usage.documentsCount,
        documentsLimit: summary.limits.maxDocuments,
      },
      whatsapp: session ? { status: session.status, number: session.phoneNumber } : { status: 'NOT_CONNECTED' },
      faqs,
      flows,
      contacts,
    };
  }
}

function toolError(text: string) {
  return { content: [{ type: 'text', text }], isError: true };
}
