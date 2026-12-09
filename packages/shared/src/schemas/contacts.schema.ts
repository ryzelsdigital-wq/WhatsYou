import { z } from 'zod';

export const CONTACT_STAGES = ['NEW', 'INTERESTED', 'FOLLOW_UP', 'CONVERTED', 'LOST'] as const;
export const CONTACT_SOURCES = ['WHATSAPP', 'MANUAL', 'IMPORT'] as const;

const tag = z.string().trim().min(1).max(40);

export const listContactsQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  tag: tag.optional(),
  /** Contacts with no tags at all. */
  untagged: z.coerce.boolean().optional(),
  stage: z.enum(CONTACT_STAGES).optional(),
  source: z.enum(CONTACT_SOURCES).optional(),
  addedWithinDays: z.coerce.number().int().min(1).max(3650).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(10).max(100).default(50),
});
export type ListContactsQuery = z.infer<typeof listContactsQuerySchema>;

/**
 * Turns what people type or paste into digits with country code, e.g.
 * "+92 300 1234567" or "0300-1234567" -> "923001234567". Returns null when it can't be a number.
 * Numbers starting with a single 0 use the default country code.
 */
export function normalizePhone(raw: string, defaultCountryCode = '92'): string | null {
  const digitsMap: Record<string, string> = {};
  for (let i = 0; i < 10; i++) {
    digitsMap[String.fromCharCode(0x06f0 + i)] = String(i);
    digitsMap[String.fromCharCode(0x0660 + i)] = String(i);
  }
  let s = raw.trim().replace(/[۰-۹٠-٩]/g, (d) => digitsMap[d] ?? d);
  if (s.startsWith('+')) s = s.slice(1);
  s = s.replace(/[\s\-().]/g, '');
  if (!/^\d+$/.test(s)) return null;
  if (s.startsWith('00')) s = s.slice(2);
  else if (s.startsWith('0')) s = defaultCountryCode + s.slice(1);
  return s.length >= 10 && s.length <= 15 ? s : null;
}

export const createContactSchema = z.object({
  name: z.string().trim().min(1).max(120),
  phoneNumber: z
    .string()
    .trim()
    .max(30)
    .transform((v, ctx) => {
      const n = normalizePhone(v);
      if (!n) ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Enter a phone number with country code, like +92 300 1234567.' });
      return n ?? '';
    }),
  tags: z.array(tag).max(30).default([]),
  city: z.string().trim().max(120).optional(),
  notes: z.string().trim().max(2000).optional(),
});
export type CreateContactInput = z.infer<typeof createContactSchema>;

export const updateContactSchema = z.object({
  name: z.string().trim().max(120).nullable().optional(),
  tags: z.array(tag).max(30).optional(),
  city: z.string().trim().max(120).nullable().optional(),
  interest: z.string().trim().max(300).nullable().optional(),
  budget: z.string().trim().max(120).nullable().optional(),
  notes: z.string().trim().max(4000).nullable().optional(),
  status: z.enum(CONTACT_STAGES).optional(),
});
export type UpdateContactInput = z.infer<typeof updateContactSchema>;

export const bulkContactsSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('addTag'), ids: z.array(z.string()).min(1).max(1000), tag }),
  z.object({ action: z.literal('removeTag'), ids: z.array(z.string()).min(1).max(1000), tag }),
  z.object({ action: z.literal('setStage'), ids: z.array(z.string()).min(1).max(1000), stage: z.enum(CONTACT_STAGES) }),
  z.object({ action: z.literal('delete'), ids: z.array(z.string()).min(1).max(1000) }),
]);
export type BulkContactsInput = z.infer<typeof bulkContactsSchema>;

export const renameTagSchema = z.object({ from: tag, to: tag });

export interface ContactItemDto {
  id: string;
  displayName: string;
  name: string | null;
  savedName: string | null;
  phoneNumber: string;
  tags: string[];
  stage: (typeof CONTACT_STAGES)[number];
  source: string;
  city: string | null;
  conversationId: string | null;
  lastMessageAt: string | null;
  createdAt: string;
}

export interface ContactDetailDto extends ContactItemDto {
  interest: string | null;
  budget: string | null;
  quantity: string | null;
  preferredTime: string | null;
  notes: string | null;
}

export interface ContactListDto {
  total: number;
  page: number;
  pageSize: number;
  items: ContactItemDto[];
}

export interface ContactTagCountDto {
  tag: string;
  count: number;
}

export interface ContactTagsDto {
  totalContacts: number;
  untagged: number;
  tags: ContactTagCountDto[];
}

export interface ContactImportResultDto {
  created: number;
  updated: number;
  skipped: number;
  /** A few example problems, e.g. "Row 12: phone number missing". */
  problems: string[];
}
