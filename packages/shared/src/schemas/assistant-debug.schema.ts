import { z } from 'zod';

export const HANDOFF_KINDS = ['LOW_CONFIDENCE', 'AI_HANDOFF', 'NO_ANSWER', 'VOICE_NOTE', 'MEDIA', 'FLOW', 'FLOW_TIMER', 'TEAM'] as const;
export type HandoffKind = (typeof HANDOFF_KINDS)[number];

export const ALERT_STATUSES = ['NOT_NEEDED', 'NO_NUMBER', 'QUEUED', 'SENT', 'FAILED'] as const;
export type AlertStatus = (typeof ALERT_STATUSES)[number];

export const listHandoffLogsQuerySchema = z.object({
  kind: z.enum(HANDOFF_KINDS).optional(),
  cursor: z.string().max(64).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});
export type ListHandoffLogsQuery = z.infer<typeof listHandoffLogsQuerySchema>;

export interface HandoffLogDto {
  id: string;
  createdAt: string;
  conversationId: string;
  contactName: string | null;
  phoneNumber: string;
  kind: HandoffKind;
  reason: string;
  question: string | null;
  confidence: number | null;
  sourcesFound: number | null;
  topScore: number | null;
  alertStatus: AlertStatus;
  alertNote: string | null;
}

export interface HandoffLogListDto {
  items: HandoffLogDto[];
  nextCursor: string | null;
  /** Handoffs in the last 7 days, by kind. */
  lastWeek: Partial<Record<HandoffKind, number>>;
  alertPhoneSet: boolean;
  /** The alert number is the WhatsApp number the assistant runs on. */
  alertPhoneIsBusinessNumber: boolean;
}
