import { z } from 'zod';

export const WHATSAPP_SESSION_STATUSES = [
  'CONNECTING',
  'QR_PENDING',
  'CONNECTED',
  'DISCONNECTED',
  'LOGGED_OUT',
] as const;
export type WhatsAppSessionStatusType = (typeof WHATSAPP_SESSION_STATUSES)[number];

export const whatsAppControlJobSchema = z.object({
  tenantId: z.string().min(1),
  action: z.enum(['CONNECT', 'LOGOUT', 'STOP']),
  requestedByUserId: z.string().min(1).optional(),
});
export type WhatsAppControlJobPayload = z.infer<typeof whatsAppControlJobSchema>;

export const incomingMessageJobSchema = z.object({
  tenantId: z.string().min(1),
  whatsappMessageId: z.string().min(1),
  remoteJid: z.string().min(3),
  phoneNumber: z.string().min(4),
  pushName: z.string().nullable(),
  messageType: z.enum(['TEXT', 'IMAGE', 'AUDIO']),
  text: z.string(),
  mediaStorageKey: z.string().nullable().optional(),
  mimeType: z.string().nullable().optional(),
  timestamp: z.string().datetime(),
});
export type IncomingMessageJobPayload = z.infer<typeof incomingMessageJobSchema>;

export const outgoingMessageJobSchema = z
  .object({
    tenantId: z.string().min(1),
    remoteJid: z
      .string()
      .min(3)
      .refine(
        (jid) => !jid.endsWith('@g.us') && !jid.endsWith('@broadcast') && !jid.endsWith('@newsletter'),
        'Group, broadcast, and newsletter JIDs are blocked by anti-ban policy.',
      ),
    /** Owner alert for a handoff: its delivery result is written to this HandoffLog. */
    handoffLogId: z.string().max(64).optional(),
    // Caption when media is attached; may be empty only then
    text: z.string().trim().max(4096),
    media: z
      .object({
        storageKey: z.string().min(1).max(500),
        mimeType: z.string().min(1).max(120),
        fileName: z.string().min(1).max(200),
      })
      .optional(),
    isOwnerSystemAlert: z.boolean().default(false),
    correlationId: z.string().optional(),
    messageId: z.string().optional(),
    conversationId: z.string().optional(),
  })
  .strict()
  .refine((p) => p.text.length > 0 || !!p.media, { message: 'Message text cannot be empty.', path: ['text'] });
export type OutgoingMessageJobPayload = z.infer<typeof outgoingMessageJobSchema>;

export const sendWhatsAppMessageInputSchema = z.object({
  remoteJid: z
    .string()
    .trim()
    .min(3)
    .refine(
      (jid) => !jid.endsWith('@g.us') && !jid.endsWith('@broadcast') && !jid.endsWith('@newsletter'),
      'Cannot send to groups or broadcasts.',
    ),
  text: z.string().trim().min(1, 'Message text cannot be empty.').max(4096),
});
export type SendWhatsAppMessageInput = z.infer<typeof sendWhatsAppMessageInputSchema>;

export const whatsAppRealtimeEventSchema = z.object({
  type: z.enum(['status', 'qr', 'connected', 'disconnected', 'error']),
  tenantId: z.string().min(1),
  status: z.enum(WHATSAPP_SESSION_STATUSES),
  qrCode: z.string().nullable().optional(),
  qrExpiresAt: z.string().datetime().nullable().optional(),
  phoneNumber: z.string().nullable().optional(),
  pushName: z.string().nullable().optional(),
  reason: z.string().nullable().optional(),
  timestamp: z.string().datetime(),
});
export type WhatsAppRealtimeEvent = z.infer<typeof whatsAppRealtimeEventSchema>;

export interface WhatsAppSessionDto {
  status: WhatsAppSessionStatusType;
  phoneNumber: string | null;
  jid: string | null;
  pushName: string | null;
  qrCode: string | null;
  qrExpiresAt: string | null;
  lastConnectedAt: string | null;
  lastDisconnectedAt: string | null;
  disconnectReason: string | null;
  dailySendCount: number;
  dailySendCap: number;
  recentContacts: Array<{
    remoteJid: string;
    phoneNumber: string;
    pushName: string | null;
    lastInboundAt: string;
  }>;
}
