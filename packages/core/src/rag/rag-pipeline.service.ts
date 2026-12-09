import { z } from 'zod';
import {
  getRawPrismaClient,
  HybridSearchResult,
  PrismaClient,
  runWithTenantContext,
  searchTenantKnowledgeChunks,
} from '@replymate/database';
import type { RetrievedSourceDto, TestBotResponseDto } from '@replymate/shared';
import { createChatProvider, createEmbeddingProvider, PlatformLlmKeys } from '../llm/llm.factory';
import { extractJsonFromText } from '../llm/llm.types';
import { estimateTokenCostMicros } from '../llm/pricing';
import { renderPromptTemplate } from '../prompts/prompt-loader';
import { loadGuardDefaults } from '../guard/guard-config';
import { findCachedAnswer, isShareableAnswer, saveCachedAnswer } from './answer-cache';
import {
  createCanary,
  detectLanguage,
  filterAssistantReply,
  offTopicReply,
  platformRulesPrompt,
} from '../guard/topic-guard';

const structuredReplySchema = z.object({
  messages: z.array(z.string().trim().min(1)).min(1).max(3),
  handoff: z.boolean(),
  handoff_reason: z.string().optional().default(''),
  confidence: z.number().min(0).max(1),
});

type ImprovementRow = { kind: string; phrase: string | null; text: string };

function aliasPhrases(phrase: string | null): string[] {
  return (phrase ?? '')
    .split(',')
    .map((p) => p.trim().toLowerCase())
    .filter((p) => p.length >= 2);
}

function mentions(text: string, phrase: string): boolean {
  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}($|[^\\p{L}\\p{N}])`, 'iu').test(text);
}

/** Adds what the customer means to the search when they use one of the owner's alias words. */
export function expandWithAliases(searchQuery: string, customerText: string, rows: ImprovementRow[]): string {
  const extra: string[] = [];
  for (const r of rows) {
    if (r.kind !== 'ALIAS') continue;
    if (aliasPhrases(r.phrase).some((p) => mentions(customerText, p) || mentions(searchQuery, p))) extra.push(r.text);
  }
  return extra.length ? `${searchQuery} ${extra.join(' ')}`.slice(0, 1000) : searchQuery;
}

/** The owner's corrections as prompt lines, capped so they can't crowd out the knowledge. */
export function formatImprovements(rows: ImprovementRow[]): string {
  const lines: string[] = [];
  let size = 0;
  for (const r of rows) {
    const line =
      r.kind === 'ALIAS'
        ? `- When a customer says ${aliasPhrases(r.phrase).map((p) => `"${p}"`).join(' or ')}, they mean: ${r.text}`
        : `- ${r.text}`;
    if (size + line.length > 4000) break;
    lines.push(line);
    size += line.length;
  }
  return lines.length ? lines.join('\n') : 'None';
}

/** WhatsApp bolds with *one* star and has no headings, so convert common Markdown. */
export function toWhatsAppFormatting(text: string): string {
  return text
    .replace(/\*\*(.+?)\*\*/g, '*$1*')
    .replace(/__(.+?)__/g, '_$1_')
    .replace(/^#{1,6}\s+/gm, '')
    .trim();
}

/**
 * Reads the model's JSON reply without failing on small format slips
 * (a single string instead of a list, four messages, "0.9" as text, a missing confidence).
 * Throws only when there is no usable reply at all.
 */
export function parseStructuredReply(raw: unknown): z.infer<typeof structuredReplySchema> {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const rawMessages = obj.messages ?? obj.message ?? obj.reply ?? obj.text;
  const list = (Array.isArray(rawMessages) ? rawMessages : [rawMessages])
    .filter((m): m is string => typeof m === 'string')
    .map((m) => m.trim())
    .filter(Boolean);
  const handoffRaw = obj.handoff;
  const handoff = handoffRaw === true || handoffRaw === 'true';
  if (list.length === 0 && !handoff) throw new Error('No reply messages');
  // Keep the first two as they are and join the rest, so nothing is lost
  const messages = list.length > 3 ? [...list.slice(0, 2), list.slice(2).join('\n')] : list;
  const rawConfidence = typeof obj.confidence === 'string' ? Number.parseFloat(obj.confidence) : obj.confidence;
  let confidence = typeof rawConfidence === 'number' && Number.isFinite(rawConfidence) ? rawConfidence : handoff ? 0.3 : 0.8;
  if (confidence > 1 && confidence <= 100) confidence = confidence / 100;
  confidence = Math.min(1, Math.max(0, confidence));
  return structuredReplySchema.parse({
    messages: messages.length ? messages.map(toWhatsAppFormatting) : ['…'],
    handoff,
    handoff_reason: typeof obj.handoff_reason === 'string' ? obj.handoff_reason : '',
    confidence,
  });
}

export interface RunRagReplyParams {
  tenantId: string;
  query: string;
  source: 'WHATSAPP' | 'TEST_BOT';
  conversationId?: string | null;
  history?: Array<{ role: 'customer' | 'assistant'; content: string }>;
  platformKeys: PlatformLlmKeys;
  prisma?: PrismaClient;
  /** Used to avoid saving personal answers to answer memory. */
  customerName?: string | null;
}

export interface RagUsageRecord {
  operation: 'REWRITE' | 'EMBED' | 'REPLY' | 'HANDOFF_ALERT';
  provider: 'OPENAI' | 'GEMINI' | 'ANTHROPIC';
  model: string;
  tokensInput: number;
  tokensOutput: number;
  costMicros: number;
  usedOwnKey: boolean;
}

export interface RunRagReplyOutput extends TestBotResponseDto {
  rewrittenQuery: string;
  tokensInput: number;
  tokensOutput: number;
  estimatedCostMicros: number;
  modelUsed: string;
  providerUsed: 'OPENAI' | 'GEMINI' | 'ANTHROPIC';
  usedOwnKey: boolean;
  usageRecords: RagUsageRecord[];
  /** Set when the reply check replaced the AI's answer (code or leaked instructions). */
  guardFiltered?: 'code' | 'leak';
  /** The answer came from answer memory; the main AI was not called. */
  fromCache?: boolean;
}

const GREETING_PATTERNS = [
  /^(hi|hey|hello|helo|hlo|hy|yo|sup|greetings|hola)[!.,?\s]*$/i,
  /^(salam|salaam|aoa|assalam[\s-]*o[\s-]*alaikum|as[\s-]*salamu[\s-]*alaikum|walaikum[\s-]*assalam|walikum[\s-]*salam)[!.,?\s]*$/i,
  /^(good\s+(morning|afternoon|evening|night)|gm|ge)[!.,?\s]*$/i,
  /^(how\s+are\s+(you|u)(\s+doing)?|what'?s\s+up|whats\s+up|what'?s\s+going\s+on|kya\s+haal\s+(hai|hn)|kaise\s+(ho|hain)|kia\s+hal\s+h)[?!.,\s]*$/i,
  /^(hi|hey|hello|salam|aoa)[,\s]+(how\s+are\s+(you|u)|there|team|sir|ma'?am)[?!.,\s]*$/i,
  /^(thanks|thank\s+you|thx|ty|shukriya|jazakallah|ok|okay|alright|cool|great|bye|goodbye|allah\s+hafiz)[!.,?\s]*$/i,
];

/** The first five patterns are hellos and openers; the last one is thanks and goodbyes. */
const OPENER_PATTERNS = GREETING_PATTERNS.slice(0, 5);

/**
 * True for a general opener with no specific question, like "hi", "salam" or "how are you".
 * Thanks and goodbyes are not openers. Used by the "general message" flow trigger.
 */
export function isGeneralOpener(query: string): boolean {
  const normalized = query.trim().replace(/\s+/g, ' ');
  if (!normalized || normalized.length > 64) return false;
  return OPENER_PATTERNS.some((pattern) => pattern.test(normalized));
}

/**
 * Matches pure greetings, small-talk openers, or polite closings so they are answered warmly
 * instead of locking the conversation into HUMAN handoff mode.
 */
export function isConversationalGreetingOrSmallTalk(query: string): boolean {
  const normalized = query.trim().replace(/\s+/g, ' ');
  if (!normalized || normalized.length > 64) return false;
  return GREETING_PATTERNS.some((pattern) => pattern.test(normalized));
}

function formatBusinessHours(businessHoursEnabled: boolean, json: unknown, timezone: string): string {
  if (!businessHoursEnabled || !json || typeof json !== 'object') {
    return `24/7 (${timezone})`;
  }
  const entries = Object.entries(json as Record<string, { enabled?: boolean; open?: string; close?: string }>)
    .map(([day, cfg]) =>
      cfg?.enabled ? `${day}: ${cfg.open ?? '09:00'}-${cfg.close ?? '18:00'}` : `${day}: Closed`,
    );
  return `${entries.join(', ')} (${timezone})`;
}

function mapSourceDto(chunk: HybridSearchResult): RetrievedSourceDto {
  const meta = (chunk.metadata ?? {}) as { page?: number; url?: string; heading?: string };
  return {
    chunkId: chunk.chunkId,
    documentId: chunk.documentId,
    sourceName: chunk.sourceName,
    page: typeof meta.page === 'number' ? meta.page : null,
    url: typeof meta.url === 'string' ? meta.url : null,
    heading: typeof meta.heading === 'string' ? meta.heading : null,
    excerpt: chunk.content.slice(0, 260),
    vectorScore: Number(chunk.vectorScore.toFixed(4)),
    textScore: Number(chunk.textScore.toFixed(4)),
    combinedScore: Number(chunk.combinedScore.toFixed(4)),
  };
}

export class RagPipelineService {
  async generateGroundedReply(params: RunRagReplyParams): Promise<RunRagReplyOutput> {
    const rawPrisma = params.prisma ?? getRawPrismaClient();

    return runWithTenantContext({ tenantId: params.tenantId, role: 'SYSTEM_WORKER' }, async () => {
      const [tenant, settings, readyDocsCount] = await Promise.all([
        rawPrisma.tenant.findUniqueOrThrow({
          where: { id: params.tenantId },
          select: {
            id: true,
            businessName: true,
            businessDescription: true,
            timezone: true,
          },
        }),
        rawPrisma.tenantAiSettings.upsert({
          where: { tenantId: params.tenantId },
          create: { tenantId: params.tenantId },
          update: {},
        }),
        rawPrisma.document.count({
          where: { tenantId: params.tenantId, status: 'READY' },
        }),
      ]);
      // The owner's standing corrections ("Improvements" in the Assistant page)
      const improvements = await Promise.resolve()
        .then(() =>
          rawPrisma.assistantImprovement.findMany({
            where: { tenantId: params.tenantId, enabled: true },
            orderBy: { createdAt: 'asc' },
            select: { kind: true, phrase: true, text: true },
          }),
        )
        .catch(() => [] as Array<{ kind: string; phrase: string | null; text: string }>);

      const chatClient = createChatProvider(settings, params.platformKeys);
      // Non-removable platform rules + reply check (independent of the owner's settings)
      const guardDefaults = await loadGuardDefaults(rawPrisma);
      const canary = createCanary();
      const safeReply = offTopicReply({
        businessName: tenant.businessName,
        language: detectLanguage(params.query),
        customReply: settings.guardOffTopicReply,
        platformReply: guardDefaults.offTopicReply,
      });
      const platformRules = platformRulesPrompt({
        businessName: tenant.businessName,
        agentName: settings.agentName,
        offTopicReply: safeReply,
        canary,
      });
      const usageRecords: RagUsageRecord[] = [];
      let totalInput = 0;
      let totalOutput = 0;

      // 1. Rewrite query into standalone search keywords when history exists or on WhatsApp
      let searchQuery = params.query.trim();
      const last6 = (params.history ?? []).slice(-6);
      if (last6.length > 0 || params.source === 'WHATSAPP') {
        try {
          const historyText =
            last6.length > 0
              ? last6.map((h) => `${h.role === 'assistant' ? 'Agent' : 'Customer'}: ${h.content}`).join('\n')
              : '(none)';
          const rewritePrompt = renderPromptTemplate(
            'query-rewrite',
            {
              last_6_messages: historyText,
              message: params.query,
            },
            settings.promptVersion || 'v1',
          );
          const rewriteRes = await chatClient.chatComplete({
            model: settings.chatModel,
            temperature: 0,
            maxTokens: 120,
            messages: [{ role: 'user', content: rewritePrompt }],
          });
          const cleanedRewrite = rewriteRes.text.trim().replace(/^["']|["']$/g, '');
          if (cleanedRewrite.length > 0) {
            searchQuery = cleanedRewrite;
          }
          const rewriteCost = estimateTokenCostMicros({
            model: rewriteRes.model,
            tokensInput: rewriteRes.tokensInput,
            tokensOutput: rewriteRes.tokensOutput,
          });
          totalInput += rewriteRes.tokensInput;
          totalOutput += rewriteRes.tokensOutput;
          usageRecords.push({
            operation: 'REWRITE',
            provider: settings.provider,
            model: rewriteRes.model,
            tokensInput: rewriteRes.tokensInput,
            tokensOutput: rewriteRes.tokensOutput,
            costMicros: rewriteCost,
            usedOwnKey: settings.useOwnApiKey,
          });
        } catch {
          // Fall back cleanly to raw customer query if rewrite fails
        }
      }

      // Words customers use for a product are added to the search, e.g. "weathershield" also finds Weather Defender
      searchQuery = expandWithAliases(searchQuery, params.query, improvements);

      const questionLanguage = detectLanguage(params.query);
      const useAnswerMemory =
        params.source === 'WHATSAPP' && settings.answerCacheEnabled && !isConversationalGreetingOrSmallTalk(params.query);
      let cacheVector: number[] | null = null;
      let cacheEmbedModel = '';

      let chunks: HybridSearchResult[] = [];
      if (readyDocsCount > 0) {
        const { client: embedClient, model: embedModel } = createEmbeddingProvider(
          settings,
          params.platformKeys,
        );
        const embedResult = await embedClient.embedTexts([searchQuery], embedModel);
        const queryVector = embedResult.vectors[0];
        if (!queryVector) {
          throw new Error('Embedding provider returned no vector for query.');
        }

        const embedCost = estimateTokenCostMicros({
          model: embedResult.model,
          tokensInput: embedResult.tokensInput,
          tokensOutput: 0,
        });
        totalInput += embedResult.tokensInput;
        usageRecords.push({
          operation: 'EMBED',
          provider: embedClient.provider,
          model: embedResult.model,
          tokensInput: embedResult.tokensInput,
          tokensOutput: 0,
          costMicros: embedCost,
          usedOwnKey: settings.useOwnApiKey && settings.provider === embedClient.provider,
        });

        // Answer memory: reuse a saved answer to a very similar question in the same language
        if (useAnswerMemory) {
          cacheVector = queryVector;
          cacheEmbedModel = embedResult.model;
          const cached = await findCachedAnswer(rawPrisma, {
            tenantId: params.tenantId,
            vector: queryVector,
            language: questionLanguage,
            embedModel: embedResult.model,
          }).catch(() => null);
          if (cached) {
            return {
              rewrittenQuery: searchQuery,
              messages: cached.messages,
              handoff: false,
              handoffReason: '',
              confidence: 1,
              usedFallback: false,
              topSimilarityScore: null,
              sources: [],
              tokensInput: totalInput,
              tokensOutput: totalOutput,
              estimatedCostMicros: usageRecords.reduce((sum, r) => sum + r.costMicros, 0),
              modelUsed: 'answer-memory',
              providerUsed: settings.provider,
              usedOwnKey: settings.useOwnApiKey,
              usageRecords,
              fromCache: true,
            };
          }
        }

        chunks = await searchTenantKnowledgeChunks(rawPrisma, {
          queryText: searchQuery,
          queryEmbedding: queryVector,
          limit: Math.min(settings.maxContextChunks || 6, 6),
          minVectorSimilarity: settings.similarityThreshold,
        });

        if (chunks.length === 0 && !isConversationalGreetingOrSmallTalk(params.query)) {
          chunks = await searchTenantKnowledgeChunks(rawPrisma, {
            queryText: searchQuery,
            queryEmbedding: queryVector,
            limit: Math.min(settings.maxContextChunks || 6, 4),
            minVectorSimilarity: Math.min(settings.similarityThreshold, 0.25),
          });
        }
      }

      const sources = chunks.map(mapSourceDto);
      const topScore = sources[0]?.vectorScore ?? null;

      if (chunks.length === 0) {
        if (isConversationalGreetingOrSmallTalk(params.query)) {
          let greetingReply = `Hello! Welcome to ${tenant.businessName}. How can I help you today?`;
          let greetingModel = settings.chatModel;
          const ownerPromptNote = settings.customInstructions?.trim()
            ? ` Follow these assistant instructions: ${settings.customInstructions.trim()}`
            : '';
          try {
            const greetingCompletion = await chatClient.chatComplete({
              model: settings.chatModel,
              temperature: settings.temperature,
              maxTokens: 120,
              messages: [
                {
                  role: 'system',
                  content: `You are ${settings.agentName}, representing ${tenant.businessName}. Tone: ${settings.tone}. Emoji policy: ${settings.emojiPolicy}. Reply warmly to the customer's greeting or small talk in 1-2 short sentences (under 35 words) in their language/script, and ask how you can help them today regarding ${settings.primaryGoal}.${ownerPromptNote} Do not invent any prices or policies.\n\n${platformRules}`,
                },
                { role: 'user', content: params.query },
              ],
            });
            if (greetingCompletion.text.trim()) {
              greetingReply = greetingCompletion.text.trim();
            }
            greetingModel = greetingCompletion.model;
            const greetCost = estimateTokenCostMicros({
              model: greetingCompletion.model,
              tokensInput: greetingCompletion.tokensInput,
              tokensOutput: greetingCompletion.tokensOutput,
            });
            totalInput += greetingCompletion.tokensInput;
            totalOutput += greetingCompletion.tokensOutput;
            usageRecords.push({
              operation: 'REPLY',
              provider: settings.provider,
              model: greetingCompletion.model,
              tokensInput: greetingCompletion.tokensInput,
              tokensOutput: greetingCompletion.tokensOutput,
              costMicros: greetCost,
              usedOwnKey: settings.useOwnApiKey,
            });
          } catch {
            // Fall back to deterministic friendly greeting without locking conversation
          }

          const greetingChecked = filterAssistantReply({ messages: [greetingReply], canary, replacement: safeReply, businessName: tenant.businessName });
          const estimatedCostMicros = usageRecords.reduce((sum, r) => sum + r.costMicros, 0);
          return {
            rewrittenQuery: searchQuery,
            messages: greetingChecked.messages,
            ...(greetingChecked.replaced ? { guardFiltered: greetingChecked.reason } : {}),
            handoff: false,
            handoffReason: '',
            confidence: 0.95,
            usedFallback: false,
            topSimilarityScore: topScore,
            sources: [],
            tokensInput: totalInput,
            tokensOutput: totalOutput,
            estimatedCostMicros,
            modelUsed: greetingModel,
            providerUsed: settings.provider,
            usedOwnKey: settings.useOwnApiKey,
            usageRecords,
          };
        }

        if (!settings.customInstructions?.trim()) {
          const reason = readyDocsCount === 0 ? 'NO_CHUNKS' : 'LOW_SIMILARITY';
          await rawPrisma.unansweredQuestion.create({
            data: {
              tenantId: params.tenantId,
              source: params.source,
              conversationId: params.conversationId ?? null,
              questionText: params.query,
              reason,
              topSimilarityScore: topScore,
            },
          });

          const estimatedCostMicros = usageRecords.reduce((sum, r) => sum + r.costMicros, 0);
          return {
            rewrittenQuery: searchQuery,
            messages: [settings.fallbackMessage],
            handoff: true,
            handoffReason:
              readyDocsCount === 0
                ? 'No indexed documents available in knowledge base.'
                : 'No matching knowledge chunks above similarity threshold.',
            confidence: 0,
            usedFallback: true,
            topSimilarityScore: topScore,
            sources: [],
            tokensInput: totalInput,
            tokensOutput: totalOutput,
            estimatedCostMicros,
            modelUsed: settings.chatModel,
            providerUsed: settings.provider,
            usedOwnKey: settings.useOwnApiKey,
            usageRecords,
          };
        }
      }

      const formattedChunks =
        chunks.length > 0
          ? chunks
              .map((c, idx) => {
                const meta = (c.metadata ?? {}) as { page?: number; url?: string; heading?: string };
                const loc = [
                  c.sourceName,
                  meta.heading ? `Section: ${meta.heading}` : null,
                  meta.page ? `Page ${meta.page}` : null,
                  meta.url ? meta.url : null,
                ]
                  .filter(Boolean)
                  .join(' | ');
                return `[Source ${idx + 1}: ${loc}]\n${c.content}`;
              })
              .join('\n\n---\n\n')
          : '(No matching uploaded document excerpts were retrieved for this message. Follow the Assistant Prompt / Owner Instructions if they explicitly answer this query; otherwise set "handoff": true.)';

      const systemPrompt = renderPromptTemplate(
        'system-reply',
        {
          agent_name: settings.agentName,
          business_name: tenant.businessName,
          business_description: tenant.businessDescription ?? '',
          primary_goal: settings.primaryGoal,
          bot_disclosure_line: settings.botDisclosureLine,
          tone: settings.tone,
          emoji_policy: settings.emojiPolicy,
          discount_rules: settings.discountRules,
          business_hours: formatBusinessHours(
            settings.businessHoursEnabled,
            settings.businessHoursJson,
            settings.timezone || tenant.timezone,
          ),
          contact_info: settings.contactInfo ?? 'Not specified',
          custom_instructions: settings.customInstructions ?? 'None',
          improvements: formatImprovements(improvements),
          retrieved_chunks: formattedChunks,
        },
        settings.promptVersion || 'v1',
      );

      const historyMessages = (params.history ?? []).map((h) => ({
        role: h.role === 'assistant' ? ('assistant' as const) : ('user' as const),
        content: h.content,
      }));

      const completion = await chatClient.chatComplete({
        model: settings.chatModel,
        temperature: settings.temperature,
        jsonMode: true,
        maxTokens: 800,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'system', content: platformRules },
          ...historyMessages,
          { role: 'user', content: params.query },
        ],
      });

      const replyCost = estimateTokenCostMicros({
        model: completion.model,
        tokensInput: completion.tokensInput,
        tokensOutput: completion.tokensOutput,
      });
      totalInput += completion.tokensInput;
      totalOutput += completion.tokensOutput;
      usageRecords.push({
        operation: 'REPLY',
        provider: settings.provider,
        model: completion.model,
        tokensInput: completion.tokensInput,
        tokensOutput: completion.tokensOutput,
        costMicros: replyCost,
        usedOwnKey: settings.useOwnApiKey,
      });

      let parsedReply: z.infer<typeof structuredReplySchema>;
      let usedFallback = false;
      try {
        const jsonRaw = extractJsonFromText(completion.text);
        parsedReply = parseStructuredReply(JSON.parse(jsonRaw));
        // A handoff with no wording of its own gets the owner's fallback message
        if (parsedReply.handoff && parsedReply.messages.length === 1 && parsedReply.messages[0] === '…') {
          parsedReply.messages = [settings.fallbackMessage];
        }
      } catch {
        usedFallback = true;
        parsedReply = {
          messages: [settings.fallbackMessage],
          handoff: true,
          handoff_reason: 'LLM returned invalid structured JSON output.',
          confidence: 0,
        };
      }

      if (
        parsedReply.handoff ||
        parsedReply.confidence < settings.minConfidenceThreshold ||
        usedFallback
      ) {
        await rawPrisma.unansweredQuestion.create({
          data: {
            tenantId: params.tenantId,
            source: params.source,
            conversationId: params.conversationId ?? null,
            questionText: params.query,
            reason: usedFallback
              ? 'LLM_FALLBACK'
              : parsedReply.handoff
                ? 'HUMAN_HANDOFF'
                : 'LOW_SIMILARITY',
            topSimilarityScore: topScore,
          },
        });
      }

      const checked = filterAssistantReply({ messages: parsedReply.messages, canary, replacement: safeReply, businessName: tenant.businessName });
      if (checked.replaced) {
        parsedReply = { messages: checked.messages, handoff: false, handoff_reason: '', confidence: 1 };
      }

      // Save confident, knowledge-based, non-personal answers for the next customer who asks
      if (
        useAnswerMemory &&
        cacheVector &&
        chunks.length > 0 &&
        !checked.replaced &&
        !parsedReply.handoff &&
        !usedFallback &&
        parsedReply.confidence >= Math.max(settings.minConfidenceThreshold, 0.8) &&
        isShareableAnswer(checked.messages, params.customerName)
      ) {
        await saveCachedAnswer(rawPrisma, {
          tenantId: params.tenantId,
          vector: cacheVector,
          language: questionLanguage,
          embedModel: cacheEmbedModel,
          question: searchQuery,
          messages: checked.messages,
        }).catch(() => {});
      }

      const estimatedCostMicros = usageRecords.reduce((sum, r) => sum + r.costMicros, 0);
      return {
        rewrittenQuery: searchQuery,
        messages: checked.messages,
        ...(checked.replaced ? { guardFiltered: checked.reason } : {}),
        handoff: parsedReply.handoff,
        handoffReason: parsedReply.handoff_reason,
        confidence: parsedReply.confidence,
        usedFallback,
        topSimilarityScore: topScore,
        sources,
        tokensInput: totalInput,
        tokensOutput: totalOutput,
        estimatedCostMicros,
        modelUsed: completion.model,
        providerUsed: settings.provider,
        usedOwnKey: settings.useOwnApiKey,
        usageRecords,
      };
    });
  }

  async generateHandoffAlert(params: {
    businessName: string;
    customerLabel: string;
    handoffReason: string;
    history: Array<{ role: 'customer' | 'assistant'; content: string }>;
    settings: {
      provider: 'OPENAI' | 'GEMINI' | 'ANTHROPIC';
      chatModel: string;
      promptVersion: string;
      useOwnApiKey: boolean;
      encryptedApiKey: string | null;
      apiKeyIv: string | null;
      apiKeyAuthTag: string | null;
    };
    platformKeys: PlatformLlmKeys;
  }): Promise<{
    alertText: string;
    usageRecord: RagUsageRecord | null;
  }> {
    const excerpt = params.history
      .slice(-6)
      .map((m) => `${m.role === 'assistant' ? 'Agent' : params.customerLabel}: ${m.content}`)
      .join('\n');

    try {
      const chatClient = createChatProvider(params.settings, params.platformKeys);
      const prompt = renderPromptTemplate(
        'handoff-alert',
        {
          business_name: params.businessName,
          handoff_reason: params.handoffReason || 'Customer requires human assistance',
          last_6_messages: excerpt || `${params.customerLabel}: (message attached)`,
        },
        params.settings.promptVersion || 'v1',
      );
      const res = await chatClient.chatComplete({
        model: params.settings.chatModel,
        temperature: 0.2,
        maxTokens: 120,
        messages: [{ role: 'user', content: prompt }],
      });
      const text = res.text.trim();
      if (text) {
        return {
          alertText: text.slice(0, 480),
          usageRecord: {
            operation: 'HANDOFF_ALERT',
            provider: params.settings.provider,
            model: res.model,
            tokensInput: res.tokensInput,
            tokensOutput: res.tokensOutput,
            costMicros: estimateTokenCostMicros({
              model: res.model,
              tokensInput: res.tokensInput,
              tokensOutput: res.tokensOutput,
            }),
            usedOwnKey: params.settings.useOwnApiKey,
          },
        };
      }
    } catch {
      // Deterministic safe fallback below
    }

    return {
      alertText: `Human reply needed for ${params.customerLabel} (${params.businessName}). Reason: ${params.handoffReason || 'Needs team confirmation'}. Please check your Ryzels Inbox.`,
      usageRecord: null,
    };
  }
}

