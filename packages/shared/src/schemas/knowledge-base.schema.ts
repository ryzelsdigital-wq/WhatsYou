import { z } from 'zod';

export const ALLOWED_DOCUMENT_MIME_TYPES = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'text/plain',
  'text/markdown',
  'text/csv',
  'application/csv',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
] as const;

export const ALLOWED_DOCUMENT_EXTENSIONS = ['pdf', 'docx', 'txt', 'md', 'csv', 'xlsx'] as const;

export const ingestUrlSchema = z.object({
  title: z.string().trim().min(2).max(160).optional(),
  url: z
    .string()
    .trim()
    .url('Must be a valid HTTP/HTTPS URL.')
    .refine((u) => u.startsWith('http://') || u.startsWith('https://'), 'Only HTTP/HTTPS URLs are supported.'),
  crawlSitemap: z.boolean().default(false),
  maxPages: z.coerce.number().int().min(1).max(50).default(50),
});
export type IngestUrlInput = z.infer<typeof ingestUrlSchema>;

export const knowledgeIngestionJobSchema = z.object({
  tenantId: z.string().min(1),
  documentId: z.string().min(1),
});
export type KnowledgeIngestionJobPayload = z.infer<typeof knowledgeIngestionJobSchema>;

export const testBotInputSchema = z.object({
  question: z.string().trim().min(1, 'Question cannot be empty.').max(2000),
});
export type TestBotInput = z.infer<typeof testBotInputSchema>;

export const ragReplyJobSchema = z.object({
  tenantId: z.string().min(1),
  query: z.string().trim().min(1).max(4000),
  source: z.enum(['WHATSAPP', 'TEST_BOT']).default('TEST_BOT'),
  conversationId: z.string().nullable().optional(),
  history: z
    .array(
      z.object({
        role: z.enum(['customer', 'assistant']),
        content: z.string(),
      }),
    )
    .max(12)
    .default([]),
});
export type RagReplyJobPayload = z.infer<typeof ragReplyJobSchema>;

export const updateUnansweredStatusSchema = z.object({
  status: z.enum(['OPEN', 'RESOLVED', 'IGNORED']),
});
export type UpdateUnansweredStatusInput = z.infer<typeof updateUnansweredStatusSchema>;

export const businessHoursDaySchema = z.object({
  enabled: z.boolean().default(false),
  open: z.string().regex(/^\d{2}:\d{2}$/, 'Use HH:MM 24h format').default('09:00'),
  close: z.string().regex(/^\d{2}:\d{2}$/, 'Use HH:MM 24h format').default('18:00'),
});
export type BusinessHoursDay = z.infer<typeof businessHoursDaySchema>;

export const WEEK_DAY_KEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export type WeekDayKey = (typeof WEEK_DAY_KEYS)[number];

export const businessHoursJsonSchema = z.record(z.enum(WEEK_DAY_KEYS), businessHoursDaySchema);
export type BusinessHoursMap = Partial<Record<WeekDayKey, BusinessHoursDay>>;

export const updateAiSettingsSchema = z.object({
  provider: z.enum(['OPENAI', 'GEMINI', 'ANTHROPIC']).optional(),
  chatModel: z.string().trim().min(2).max(100).optional(),
  embeddingModel: z.string().trim().min(2).max(100).optional(),
  useOwnApiKey: z.boolean().optional(),
  apiKey: z.string().trim().min(10).max(300).optional(),
  clearApiKey: z.boolean().optional(),
  agentName: z.string().trim().min(1).max(80).optional(),
  primaryGoal: z.string().trim().min(2).max(300).optional(),
  botDisclosureLine: z.string().trim().min(2).max(300).optional(),
  tone: z.string().trim().min(2).max(120).optional(),
  emojiPolicy: z.string().trim().min(1).max(120).optional(),
  closingInstructions: z.string().trim().min(2).max(400).optional(),
  discountRules: z.string().trim().min(2).max(300).optional(),
  contactInfo: z.string().trim().max(400).nullable().optional(),
  customInstructions: z.string().trim().max(20000).nullable().optional(),
  fallbackMessage: z.string().trim().min(2).max(500).optional(),
  similarityThreshold: z.number().min(0).max(1).optional(),
  minConfidenceThreshold: z.number().min(0).max(1).optional(),
  temperature: z.number().min(0).max(1.5).optional(),
  autoReplyEnabled: z.boolean().optional(),
  businessHoursEnabled: z.boolean().optional(),
  timezone: z.string().trim().min(2).max(80).optional(),
  businessHoursJson: businessHoursJsonSchema.nullable().optional(),
  awayMessage: z.string().trim().min(2).max(600).optional(),
  ownerAlertPhone: z
    .string()
    .trim()
    .max(30)
    .refine((v) => !v || /^\+?\d{7,15}$/.test(v.replace(/[\s()-]/g, '')), 'Enter a valid WhatsApp phone number with country code.')
    .nullable()
    .optional(),
  dailySummaryEnabled: z.boolean().optional(),
  dailySummaryTime: z
    .string()
    .regex(/^\d{2}:\d{2}$/, 'Use HH:MM 24h format')
    .optional(),
  answerCacheEnabled: z.boolean().optional(),
  // Topic protection (all optional; empty means "work it out automatically")
  guardEnabled: z.boolean().optional(),
  guardStrictness: z.enum(['strict', 'relaxed']).optional(),
  guardSummary: z.string().trim().max(2000).nullable().optional(),
  guardAllowedTopics: z.string().trim().max(4000).nullable().optional(),
  guardAvoidTopics: z.string().trim().max(4000).nullable().optional(),
  guardOffTopicReply: z.string().trim().max(500).nullable().optional(),
});
export type UpdateAiSettingsInput = z.infer<typeof updateAiSettingsSchema>;

export const testAiKeySchema = z.object({
  provider: z.enum(['OPENAI', 'GEMINI', 'ANTHROPIC']),
  chatModel: z.string().trim().min(2).max(100),
  apiKey: z.string().trim().min(10).max(300).optional(),
});
export type TestAiKeyInput = z.infer<typeof testAiKeySchema>;

export interface TestAiKeyResultDto {
  ok: boolean;
  provider: 'OPENAI' | 'GEMINI' | 'ANTHROPIC';
  model: string;
  embeddingReady: boolean;
  message: string;
}

export interface RetrievedSourceDto {
  chunkId: string;
  documentId: string;
  sourceName: string;
  page: number | null;
  url: string | null;
  heading: string | null;
  excerpt: string;
  vectorScore: number;
  textScore: number;
  combinedScore: number;
}

export interface TestBotResponseDto {
  messages: string[];
  handoff: boolean;
  handoffReason: string;
  confidence: number;
  usedFallback: boolean;
  topSimilarityScore: number | null;
  sources: RetrievedSourceDto[];
}

export interface DocumentDto {
  id: string;
  title: string;
  sourceType: 'FILE' | 'URL' | 'SITEMAP';
  fileName: string | null;
  mimeType: string | null;
  fileSizeBytes: number | null;
  sourceUrl: string | null;
  crawlMaxPages: number | null;
  pagesCrawled: number;
  status: 'PENDING' | 'PROCESSING' | 'READY' | 'FAILED';
  chunkCount: number;
  errorMessage: string | null;
  processedAt: string | null;
  createdAt: string;
  faqs: Array<{ id: string; question: string; answer: string }>;
}

export interface UnansweredQuestionDto {
  id: string;
  source: 'WHATSAPP' | 'TEST_BOT';
  questionText: string;
  reason: 'NO_CHUNKS' | 'LOW_SIMILARITY' | 'LLM_FALLBACK' | 'HUMAN_HANDOFF';
  topSimilarityScore: number | null;
  status: 'OPEN' | 'RESOLVED' | 'IGNORED';
  createdAt: string;
}

export interface AiSettingsDto {
  provider: 'OPENAI' | 'GEMINI' | 'ANTHROPIC';
  chatModel: string;
  embeddingModel: string;
  useOwnApiKey: boolean;
  hasApiKey: boolean;
  apiKeyLast4: string | null;
  agentName: string;
  primaryGoal: string;
  botDisclosureLine: string;
  tone: string;
  emojiPolicy: string;
  closingInstructions: string;
  discountRules: string;
  contactInfo: string | null;
  customInstructions: string | null;
  fallbackMessage: string;
  similarityThreshold: number;
  minConfidenceThreshold: number;
  temperature: number;
  autoReplyEnabled: boolean;
  businessHoursEnabled: boolean;
  timezone: string;
  businessHoursJson: BusinessHoursMap | null;
  awayMessage: string;
  ownerAlertPhone: string | null;
  dailySummaryEnabled: boolean;
  dailySummaryTime: string;
  /** Reuse confident answers when customers repeat a question. */
  answerCacheEnabled: boolean;
  guardEnabled: boolean;
  guardStrictness: 'strict' | 'relaxed';
  guardSummary: string | null;
  guardAllowedTopics: string | null;
  guardAvoidTopics: string | null;
  guardOffTopicReply: string | null;
  /** Reply customers get when the owner has not written one (English example). */
  guardDefaultReply: string;
}

export const testGuardSchema = z.object({
  message: z.string().trim().min(1).max(2000),
  previous: z.string().trim().max(1000).optional(),
});
export type TestGuardInput = z.infer<typeof testGuardSchema>;

export interface TestGuardResultDto {
  allowed: boolean;
  /** Plain-language verdict shown to the owner. */
  verdict: string;
  /** The polite reply the customer would get when blocked. */
  reply: string | null;
}

export interface GuardSuggestionDto {
  summary: string;
  allowedTopics: string;
  avoidTopics: string;
}

/** Platform-wide topic protection defaults (super admin). Businesses can override on/off, strictness and reply. */
export const guardDefaultsSchema = z.object({
  enabled: z.boolean(),
  strictness: z.enum(['strict', 'relaxed']),
  maxMessageLength: z.number().int().min(100).max(10000),
  messagesPerHour: z.number().int().min(5).max(500),
  strikeLimit: z.number().int().min(1).max(20),
  muteMinutes: z.number().int().min(5).max(1440),
  offTopicReply: z.string().trim().max(500).nullable(),
});
export type GuardDefaultsInput = z.infer<typeof guardDefaultsSchema>;

export interface GuardTotalsDto {
  periodDays: number;
  /** Counts only. No message text is ever stored. */
  byKind: Record<string, number>;
  total: number;
  businessesProtected: number;
  businessesWithBlocks: number;
}
