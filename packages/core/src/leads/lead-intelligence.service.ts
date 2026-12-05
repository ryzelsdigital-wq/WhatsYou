import { z } from 'zod';
import { createChatProvider, PlatformLlmKeys, TenantAiCredentialRow } from '../llm/llm.factory';
import { extractJsonFromText } from '../llm/llm.types';
import { estimateTokenCostMicros } from '../llm/pricing';
import { renderPromptTemplate } from '../prompts/prompt-loader';

const extractedLeadSchema = z.object({
  name: z.string().trim().min(1).nullable().optional().default(null),
  city: z.string().trim().min(1).nullable().optional().default(null),
  interest: z.string().trim().min(1).nullable().optional().default(null),
  budget: z.string().trim().min(1).nullable().optional().default(null),
  quantity: z.string().trim().min(1).nullable().optional().default(null),
  preferred_time: z.string().trim().min(1).nullable().optional().default(null),
  status: z
    .enum(['NEW', 'INTERESTED', 'FOLLOW_UP', 'CONVERTED', 'LOST'])
    .optional()
    .default('NEW'),
  score: z
    .enum(['hot', 'warm', 'cold', 'HOT', 'WARM', 'COLD'])
    .optional()
    .default('cold'),
  next_follow_up_in_days: z.number().int().min(0).max(90).nullable().optional().default(null),
  summary: z.string().trim().optional().default(''),
});

export type ExtractedLeadPayload = z.infer<typeof extractedLeadSchema>;

export interface ExistingLeadFields {
  name: string | null;
  city: string | null;
  interest: string | null;
  budget: string | null;
  quantity: string | null;
  preferredTime: string | null;
  status: 'NEW' | 'INTERESTED' | 'FOLLOW_UP' | 'CONVERTED' | 'LOST';
  score: 'HOT' | 'WARM' | 'COLD';
  nextFollowUpAt: Date | null;
  summary: string | null;
}

export function mergeExtractedLeadData(
  existing: ExistingLeadFields,
  extracted: ExtractedLeadPayload,
  now = new Date(),
): ExistingLeadFields {
  const normalizedScore = extracted.score.toUpperCase() as 'HOT' | 'WARM' | 'COLD';
  const nextFollowUpAt =
    extracted.next_follow_up_in_days !== null && extracted.next_follow_up_in_days > 0
      ? new Date(now.getTime() + extracted.next_follow_up_in_days * 24 * 60 * 60 * 1000)
      : existing.nextFollowUpAt;

  return {
    name: extracted.name ?? existing.name,
    city: extracted.city ?? existing.city,
    interest: extracted.interest ?? existing.interest,
    budget: extracted.budget ?? existing.budget,
    quantity: extracted.quantity ?? existing.quantity,
    preferredTime: extracted.preferred_time ?? existing.preferredTime,
    status: extracted.status ?? existing.status,
    score: normalizedScore,
    nextFollowUpAt,
    summary: extracted.summary || existing.summary,
  };
}

export interface DailyStatsSummaryInput {
  dateKey: string;
  chats: number;
  newLeads: number;
  converted: number;
  handoffs: number;
  hotLeads: Array<{ name: string; interest: string }>;
  topQuestions: string[];
  unansweredQuestions: string[];
}

export class LeadIntelligenceService {
  async extractLeadFromConversation(params: {
    businessName: string;
    existingLead: ExistingLeadFields;
    conversationTranscript: string;
    settings: TenantAiCredentialRow & {
      chatModel: string;
      promptVersion: string;
    };
    platformKeys: PlatformLlmKeys;
  }): Promise<{
    merged: ExistingLeadFields;
    tokensInput: number;
    tokensOutput: number;
    costMicros: number;
    modelUsed: string;
  }> {
    const prompt = renderPromptTemplate(
      'lead-extraction',
      {
        business_name: params.businessName,
        existing_lead_json: JSON.stringify({
          name: params.existingLead.name,
          city: params.existingLead.city,
          interest: params.existingLead.interest,
          budget: params.existingLead.budget,
          quantity: params.existingLead.quantity,
          preferred_time: params.existingLead.preferredTime,
          status: params.existingLead.status,
          score: params.existingLead.score.toLowerCase(),
          summary: params.existingLead.summary,
        }),
        conversation: params.conversationTranscript,
      },
      params.settings.promptVersion || 'v1',
    );

    const chatClient = createChatProvider(params.settings, params.platformKeys);
    const completion = await chatClient.chatComplete({
      model: params.settings.chatModel,
      temperature: 0.1,
      maxTokens: 350,
      jsonMode: true,
      messages: [{ role: 'user', content: prompt }],
    });

    const parsed = extractedLeadSchema.parse(JSON.parse(extractJsonFromText(completion.text)));
    const merged = mergeExtractedLeadData(params.existingLead, parsed);

    return {
      merged,
      tokensInput: completion.tokensInput,
      tokensOutput: completion.tokensOutput,
      costMicros: estimateTokenCostMicros({
        model: completion.model,
        tokensInput: completion.tokensInput,
        tokensOutput: completion.tokensOutput,
      }),
      modelUsed: completion.model,
    };
  }

  async generateDailySummaryText(params: {
    businessName: string;
    stats: DailyStatsSummaryInput;
    settings: TenantAiCredentialRow & {
      chatModel: string;
      promptVersion: string;
    };
    platformKeys: PlatformLlmKeys;
  }): Promise<{
    summaryText: string;
    tokensInput: number;
    tokensOutput: number;
    costMicros: number;
    modelUsed: string | null;
  }> {
    try {
      const chatClient = createChatProvider(params.settings, params.platformKeys);
      const prompt = renderPromptTemplate(
        'daily-summary',
        {
          business_name: params.businessName,
          daily_stats_json: JSON.stringify(params.stats),
        },
        params.settings.promptVersion || 'v1',
      );
      const res = await chatClient.chatComplete({
        model: params.settings.chatModel,
        temperature: 0.3,
        maxTokens: 250,
        messages: [{ role: 'user', content: prompt }],
      });
      const text = res.text.trim();
      if (text) {
        return {
          summaryText: text.slice(0, 1200),
          tokensInput: res.tokensInput,
          tokensOutput: res.tokensOutput,
          costMicros: estimateTokenCostMicros({
            model: res.model,
            tokensInput: res.tokensInput,
            tokensOutput: res.tokensOutput,
          }),
          modelUsed: res.model,
        };
      }
    } catch {
      // Deterministic plain-text fallback below
    }

    const hotLines =
      params.stats.hotLeads.length > 0
        ? params.stats.hotLeads
            .slice(0, 5)
            .map((h) => `• ${h.name} – ${h.interest || 'Interested'}`)
            .join('\n')
        : '• None today';

    const unansweredLines =
      params.stats.unansweredQuestions.length > 0
        ? params.stats.unansweredQuestions
            .slice(0, 3)
            .map((q) => `• ${q}`)
            .join('\n')
        : '• None';

    const fallback = [
      `📊 Today's summary (${params.stats.dateKey})`,
      `- Chats: ${params.stats.chats} / New leads: ${params.stats.newLeads} / Converted: ${params.stats.converted}`,
      `🔥 Hot leads:\n${hotLines}`,
      `❓ Questions the bot couldn't answer:\n${unansweredLines}`,
      'Tip: Follow up quickly with hot leads and add missing answers to your Knowledge Base.',
    ].join('\n\n');

    return {
      summaryText: fallback,
      tokensInput: 0,
      tokensOutput: 0,
      costMicros: 0,
      modelUsed: null,
    };
  }
}
