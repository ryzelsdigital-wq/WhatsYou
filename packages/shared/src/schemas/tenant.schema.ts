import { z } from 'zod';
import { TENANT_STATUSES } from '../constants/roles';

export const listTenantsQuerySchema = z.object({
  search: z.string().trim().max(120).optional(),
  status: z.enum(TENANT_STATUSES).optional(),
  planId: z.string().trim().min(1).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export const createTenantSchema = z.object({
  name: z.string().trim().min(2).max(120),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Slug must be lowercase alphanumeric with hyphens.')
    .min(2)
    .max(64)
    .optional(),
  planId: z.string().min(1),
  status: z.enum(['TRIAL', 'ACTIVE']).default('ACTIVE'),
  businessName: z.string().trim().min(2).max(140),
  businessDescription: z.string().trim().max(1000).optional(),
  timezone: z.string().trim().min(1).max(64).default('UTC'),
  ownerName: z.string().trim().min(2).max(100),
  ownerEmail: z.string().trim().email().toLowerCase(),
  overrideMonthlyReplies: z.number().int().min(0).nullable().optional(),
  overrideMaxDocuments: z.number().int().min(0).nullable().optional(),
  overrideMaxNumbers: z.number().int().min(1).nullable().optional(),
});

export const updateTenantSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  planId: z.string().min(1).optional(),
  businessName: z.string().trim().min(2).max(140).optional(),
  businessDescription: z.string().trim().max(1000).nullable().optional(),
  timezone: z.string().trim().min(1).max(64).optional(),
  overrideMonthlyReplies: z.number().int().min(0).nullable().optional(),
  overrideMaxDocuments: z.number().int().min(0).nullable().optional(),
  overrideMaxNumbers: z.number().int().min(1).nullable().optional(),
});

export const updateTenantStatusSchema = z.object({
  status: z.enum(TENANT_STATUSES),
  reason: z.string().trim().max(500).optional(),
});

export type ListTenantsQuery = z.infer<typeof listTenantsQuerySchema>;
export type CreateTenantInput = z.infer<typeof createTenantSchema>;
export type UpdateTenantInput = z.infer<typeof updateTenantSchema>;
export type UpdateTenantStatusInput = z.infer<typeof updateTenantStatusSchema>;
