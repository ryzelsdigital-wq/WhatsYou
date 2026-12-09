import { z } from 'zod';

export const leadExtractionJobSchema = z.object({
  tenantId: z.string().min(1),
  conversationId: z.string().min(1),
  leadId: z.string().min(1),
});
export type LeadExtractionJobPayload = z.infer<typeof leadExtractionJobSchema>;

export const INBOX_VIEWS = ['all', 'needs_you', 'mine', 'unassigned', 'unread', 'ai', 'closed'] as const;
export type InboxView = (typeof INBOX_VIEWS)[number];

export const inboxQuerySchema = z.object({
  mode: z.enum(['AI', 'HUMAN']).optional(),
  view: z.enum(INBOX_VIEWS).default('all'),
  tag: z.string().trim().min(1).max(40).optional(),
  sort: z.enum(['newest', 'oldest']).default('newest'),
  search: z.string().trim().max(120).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type InboxQueryInput = z.infer<typeof inboxQuerySchema>;

export const sendInboxReplySchema = z.object({
  text: z.string().trim().min(1, 'Reply message cannot be empty.').max(4096),
});
export type SendInboxReplyInput = z.infer<typeof sendInboxReplySchema>;

export const assignConversationSchema = z.object({
  userId: z.string().min(1).max(64).nullable(),
});
export type AssignConversationInput = z.infer<typeof assignConversationSchema>;

export const closeConversationSchema = z.object({
  closed: z.boolean(),
});
export type CloseConversationInput = z.infer<typeof closeConversationSchema>;

export const handoffToggleSchema = z.object({
  reason: z.string().trim().max(300).optional(),
});
export type HandoffToggleInput = z.infer<typeof handoffToggleSchema>;

export const inboxRealtimeEventSchema = z.object({
  type: z.enum(['message', 'handoff', 'resume_ai', 'delivery', 'deleted', 'updated']),
  tenantId: z.string().min(1),
  conversationId: z.string().min(1),
  timestamp: z.string().datetime(),
});
export type InboxRealtimeEvent = z.infer<typeof inboxRealtimeEventSchema>;

export interface ConversationSummaryDto {
  id: string;
  leadId: string;
  remoteJid: string;
  phoneNumber: string;
  customerName: string | null;
  leadStatus: 'NEW' | 'INTERESTED' | 'FOLLOW_UP' | 'CONVERTED' | 'LOST';
  leadScore: 'HOT' | 'WARM' | 'COLD';
  mode: 'AI' | 'HUMAN';
  handoffReason: string | null;
  handedOffAt: string | null;
  unreadCount: number;
  lastMessageAt: string | null;
  lastMessagePreview: string | null;
  tags: string[];
  assignedAgentId: string | null;
  assignedAgentName: string | null;
  /** Set while the assistant is paused after repeated off-topic messages. */
  aiMutedUntil: string | null;
  isClosed: boolean;
}

export interface InboxCountsDto {
  all: number;
  needsYou: number;
  mine: number;
  unassigned: number;
  unread: number;
  closed: number;
}

export interface InboxAgentDto {
  id: string;
  name: string;
}

export interface MessageItemDto {
  id: string;
  conversationId: string;
  direction: 'INBOUND' | 'OUTBOUND';
  senderType: 'CUSTOMER' | 'AI' | 'HUMAN_AGENT' | 'SYSTEM';
  senderUserName: string | null;
  messageType: 'TEXT' | 'IMAGE' | 'DOCUMENT' | 'AUDIO' | 'VIDEO' | 'OTHER';
  content: string;
  transcript: string | null;
  status: 'QUEUED' | 'SENT' | 'DELIVERED' | 'READ' | 'FAILED';
  errorMessage: string | null;
  aiModelUsed: string | null;
  confidenceScore: number | null;
  sentAt: string | null;
  createdAt: string;
}

export interface ConversationDetailDto {
  conversation: ConversationSummaryDto & {
    leadInterest: string | null;
    leadCity: string | null;
    leadSummary: string | null;
    leadBudget: string | null;
    leadNotes: string | null;
    savedName: string | null;
  };
  messages: MessageItemDto[];
}
