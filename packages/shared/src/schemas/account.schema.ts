import { z } from 'zod';
import { passwordPolicySchema } from './auth.schema';

// ---------- Profile & security ----------

export const updateProfileSchema = z.object({
  name: z.string().trim().min(2, 'Write your name.').max(120),
});
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Write your current password.').max(128),
  newPassword: passwordPolicySchema,
});
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

export interface AccountSessionDto {
  id: string;
  createdAt: string;
  expiresAt: string;
  userAgent: string | null;
  ipAddress: string | null;
  current: boolean;
}

// ---------- Workspace ----------

export const updateWorkspaceSchema = z.object({
  businessName: z.string().trim().min(2, 'Write your business name.').max(120),
  timezone: z.string().trim().min(1).max(64),
  defaultLanguage: z.enum(['en', 'ur', 'roman_ur', 'ar', 'hi']),
});
export type UpdateWorkspaceInput = z.infer<typeof updateWorkspaceSchema>;

export interface WorkspaceDto {
  id: string;
  businessName: string;
  timezone: string;
  defaultLanguage: string;
  status: 'TRIAL' | 'ACTIVE' | 'SUSPENDED' | 'CANCELLED';
  createdAt: string;
  myRole: 'CLIENT_OWNER' | 'CLIENT_AGENT';
}

// ---------- API tokens (MCP) ----------

export const API_TOKEN_SCOPES = ['read', 'write', 'chats'] as const;
export type ApiTokenScope = (typeof API_TOKEN_SCOPES)[number];

export const createApiTokenSchema = z.object({
  name: z.string().trim().min(2, 'Give the token a name.').max(80),
  /** read: look only. full: look and change. */
  access: z.enum(['read', 'full']),
  /** Also allow reading chats and replying to customers. */
  chats: z.boolean().default(false),
  expiresInDays: z.union([z.literal(30), z.literal(90), z.literal(365)]).nullable(),
});
export type CreateApiTokenInput = z.infer<typeof createApiTokenSchema>;

export interface ApiTokenDto {
  id: string;
  name: string;
  prefix: string;
  scopes: ApiTokenScope[];
  lastUsedAt: string | null;
  expiresAt: string | null;
  createdAt: string;
  createdBy: string;
}

export interface CreatedApiTokenDto {
  /** Shown once; only its hash is stored. */
  token: string;
  item: ApiTokenDto;
  mcpUrl: string;
}

// ---------- Billing ----------

export const BILLING_INTERVALS = ['month', 'year'] as const;
export type BillingInterval = (typeof BILLING_INTERVALS)[number];

export const startCheckoutSchema = z.object({
  planId: z.string().min(1).max(64),
  interval: z.enum(BILLING_INTERVALS),
});
export type StartCheckoutInput = z.infer<typeof startCheckoutSchema>;

export interface BillingPlanDto {
  id: string;
  name: string;
  description: string | null;
  priceMonthlyCents: number;
  priceYearlyCents: number;
  currency: string;
  monthlyReplies: number;
  maxDocuments: number;
  maxTeamMembers: number;
  maxLeads: number;
  canBuyMonthly: boolean;
  canBuyYearly: boolean;
}

export interface BillingTransactionDto {
  id: string;
  status: string;
  amountCents: number;
  currency: string;
  invoiceNumber: string | null;
  description: string | null;
  billedAt: string;
}

export interface BillingOverviewDto {
  currentPlanId: string;
  plans: BillingPlanDto[];
  usage: { aiRepliesUsed: number; monthlyReplies: number; documents: number; maxDocuments: number; teamMembers: number; maxTeamMembers: number };
  status: 'TRIAL' | 'ACTIVE' | 'SUSPENDED' | 'CANCELLED';
  trialEndsAt: string | null;
  /** Paddle subscription, if any. Null when the agency manages this workspace by hand. */
  subscription: {
    status: string;
    interval: string | null;
    currentPeriodEnd: string | null;
    cancelAtPeriodEnd: boolean;
  } | null;
  /** False when the trial ended or the subscription stopped: the assistant doesn't reply. */
  canReply: boolean;
  managedByAgency: boolean;
  paddle: { enabled: boolean; environment: 'sandbox' | 'production'; clientToken: string | null };
  transactions: BillingTransactionDto[];
}

export interface CheckoutSessionDto {
  priceId: string;
  clientToken: string;
  environment: 'sandbox' | 'production';
  customerEmail: string;
  customData: { tenantId: string; planId: string };
}

// ---------- Self-signup ----------

export const signupSchema = z.object({
  businessName: z.string().trim().min(2, 'Write your business name.').max(120),
  name: z.string().trim().min(2, 'Write your name.').max(120),
  email: z.string().trim().toLowerCase().email('Write a valid email.'),
  password: passwordPolicySchema,
});
export type SignupInput = z.infer<typeof signupSchema>;

/**
 * Whether the assistant may reply for a workspace, from its plan state.
 * Workspaces the agency manages by hand (no Paddle subscription) keep working while ACTIVE.
 */
export function workspaceCanReply(
  t: { status: string; trialEndsAt: Date | string | null; subscriptionStatus: string | null },
  now: Date = new Date(),
): boolean {
  if (t.status === 'SUSPENDED' || t.status === 'CANCELLED') return false;
  if (t.subscriptionStatus === 'active' || t.subscriptionStatus === 'trialing' || t.subscriptionStatus === 'past_due') return true;
  if (t.subscriptionStatus === 'paused' || t.subscriptionStatus === 'canceled') return false;
  if (t.status === 'TRIAL') return !t.trialEndsAt || new Date(t.trialEndsAt).getTime() > now.getTime();
  return true;
}
