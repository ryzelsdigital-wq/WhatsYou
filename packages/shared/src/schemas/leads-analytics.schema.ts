import { z } from 'zod';

export const LEAD_STATUSES = ['NEW', 'INTERESTED', 'FOLLOW_UP', 'CONVERTED', 'LOST'] as const;
export type LeadStatusType = (typeof LEAD_STATUSES)[number];

export const LEAD_SCORES = ['HOT', 'WARM', 'COLD'] as const;
export type LeadScoreType = (typeof LEAD_SCORES)[number];

export const listLeadsQuerySchema = z.object({
  status: z.enum(LEAD_STATUSES).optional(),
  score: z.enum(LEAD_SCORES).optional(),
  search: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export type ListLeadsQuery = z.infer<typeof listLeadsQuerySchema>;

export const updateLeadSchema = z.object({
  name: z.string().trim().max(120).nullable().optional(),
  city: z.string().trim().max(120).nullable().optional(),
  interest: z.string().trim().max(240).nullable().optional(),
  budget: z.string().trim().max(120).nullable().optional(),
  quantity: z.string().trim().max(120).nullable().optional(),
  preferredTime: z.string().trim().max(120).nullable().optional(),
  notes: z.string().trim().max(2000).nullable().optional(),
  summary: z.string().trim().max(500).nullable().optional(),
  status: z.enum(LEAD_STATUSES).optional(),
  score: z.enum(LEAD_SCORES).optional(),
  nextFollowUpAt: z.string().datetime().nullable().optional(),
});
export type UpdateLeadInput = z.infer<typeof updateLeadSchema>;

export const createExportJobSchema = z.object({
  format: z.enum(['CSV', 'XLSX']),
  status: z.enum(LEAD_STATUSES).optional(),
  score: z.enum(LEAD_SCORES).optional(),
  search: z.string().trim().max(120).optional(),
});
export type CreateExportJobInput = z.infer<typeof createExportJobSchema>;

export const leadExportJobSchema = z.object({
  tenantId: z.string().min(1),
  exportJobId: z.string().min(1),
});
export type LeadExportJobPayload = z.infer<typeof leadExportJobSchema>;

export const sheetsSyncJobSchema = z.object({
  tenantId: z.string().min(1),
  leadId: z.string().optional(),
  fullSync: z.boolean().default(false),
});
export type SheetsSyncJobPayload = z.infer<typeof sheetsSyncJobSchema>;

export const updateSheetsConfigSchema = z.object({
  isEnabled: z.boolean().optional(),
  spreadsheetId: z.string().trim().max(200).nullable().optional(),
  spreadsheetTitle: z.string().trim().max(200).nullable().optional(),
  sheetTabName: z.string().trim().min(1).max(80).optional(),
});
export type UpdateSheetsConfigInput = z.infer<typeof updateSheetsConfigSchema>;

export const dailySummaryJobSchema = z.object({
  tenantId: z.string().min(1).optional(),
  dateKey: z.string().optional(),
  force: z.boolean().default(false),
});
export type DailySummaryJobPayload = z.infer<typeof dailySummaryJobSchema>;

export const analyticsQuerySchema = z.object({
  days: z.coerce.number().int().min(7).max(90).default(30),
});
export type AnalyticsQueryInput = z.infer<typeof analyticsQuerySchema>;

export interface LeadItemDto {
  id: string;
  phoneNumber: string;
  name: string | null;
  city: string | null;
  interest: string | null;
  budget: string | null;
  quantity: string | null;
  preferredTime: string | null;
  notes: string | null;
  summary: string | null;
  status: LeadStatusType;
  score: LeadScoreType;
  source: string;
  lastMessageAt: string | null;
  nextFollowUpAt: string | null;
  sheetSyncPending: boolean;
  lastSheetSyncedAt: string | null;
  conversationId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface LeadListResponseDto {
  total: number;
  page: number;
  pageSize: number;
  items: LeadItemDto[];
}

export interface LeadDetailDto extends LeadItemDto {
  activities: Array<{
    id: string;
    type: string;
    userName: string | null;
    metadata: Record<string, unknown> | null;
    createdAt: string;
  }>;
}

export interface ExportJobDto {
  id: string;
  format: 'CSV' | 'XLSX';
  status: 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED';
  rowCount: number | null;
  errorMessage: string | null;
  createdAt: string;
  completedAt: string | null;
  expiresAt: string | null;
}

export interface GoogleSheetIntegrationDto {
  connected: boolean;
  isEnabled: boolean;
  googleEmail: string | null;
  spreadsheetId: string | null;
  spreadsheetTitle: string | null;
  sheetTabName: string;
  lastSyncAt: string | null;
  lastSyncStatus: 'IDLE' | 'SYNCING' | 'SUCCESS' | 'FAILED';
  lastSyncError: string | null;
}

export interface AnalyticsDashboardDto {
  periodDays: number;
  overview: {
    totalConversations: number;
    totalLeads: number;
    convertedLeads: number;
    conversionRatePct: number;
    humanHandoffs: number;
    aiActiveChats: number;
    inboundMessages: number;
    outboundMessages: number;
    avgConfidencePct: number | null;
    totalTokensInput: number;
    totalTokensOutput: number;
    estimatedCostUsd: number;
    openUnansweredCount: number;
    /** Off-topic or unsafe messages the assistant declined in this period (count only). */
    blockedMessages: number;
  };
  leadsByStatus: Record<LeadStatusType, number>;
  leadsByScore: Record<LeadScoreType, number>;
  dailySeries: Array<{
    date: string;
    inbound: number;
    outbound: number;
    newLeads: number;
    handoffs: number;
  }>;
  topUnanswered: Array<{
    id: string;
    questionText: string;
    reason: string;
    createdAt: string;
  }>;
}
