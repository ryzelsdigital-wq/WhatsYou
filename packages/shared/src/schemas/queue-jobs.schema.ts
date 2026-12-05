import { z } from 'zod';

export const inviteEmailJobSchema = z.object({
  kind: z.literal('SEND_INVITE'),
  tenantId: z.string().min(1),
  toEmail: z.string().email(),
  recipientName: z.string().min(1),
  businessName: z.string().min(1),
  inviteUrl: z.string().url(),
  expiresHours: z.number().int().positive(),
});

export const loginOtpEmailJobSchema = z.object({
  kind: z.literal('SEND_LOGIN_OTP'),
  tenantId: z.string().nullable(),
  toEmail: z.string().email(),
  recipientName: z.string().min(1),
  otpCode: z.string().regex(/^\d{6}$/),
  expiresMinutes: z.number().int().positive(),
});

export const usageLimitAlertEmailJobSchema = z.object({
  kind: z.literal('SEND_USAGE_LIMIT_ALERT'),
  tenantId: z.string().min(1),
  toEmail: z.string().email(),
  ownerName: z.string().min(1),
  businessName: z.string().min(1),
  periodKey: z.string().min(7),
  usedReplies: z.number().int().nonnegative(),
  monthlyLimit: z.number().int().nonnegative(),
  dashboardUrl: z.string().url(),
});

export const whatsAppLoggedOutEmailJobSchema = z.object({
  kind: z.literal('SEND_WHATSAPP_LOGGED_OUT_ALERT'),
  tenantId: z.string().min(1),
  toEmail: z.string().email(),
  ownerName: z.string().min(1),
  businessName: z.string().min(1),
  reason: z.string().min(1),
  dashboardUrl: z.string().url(),
});

export const emailJobPayloadSchema = z.discriminatedUnion('kind', [
  inviteEmailJobSchema,
  loginOtpEmailJobSchema,
  usageLimitAlertEmailJobSchema,
  whatsAppLoggedOutEmailJobSchema,
]);

export type InviteEmailJobPayload = z.infer<typeof inviteEmailJobSchema>;
export type LoginOtpEmailJobPayload = z.infer<typeof loginOtpEmailJobSchema>;
export type UsageLimitAlertEmailJobPayload = z.infer<typeof usageLimitAlertEmailJobSchema>;
export type WhatsAppLoggedOutEmailJobPayload = z.infer<typeof whatsAppLoggedOutEmailJobSchema>;
export type EmailJobPayload = z.infer<typeof emailJobPayloadSchema>;
